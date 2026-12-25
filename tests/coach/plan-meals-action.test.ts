/** "Plan other dinners for this week": what the server reads, what it leaves out, and what the answer says about it. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CoachActionCard from "@/components/CoachActionCard";
import { coachActionWireSchemaFor, groundActions, type CoachAction } from "@/lib/coach/actions";
import { needsConfirmation, proposalLines, proposalTitle, waitingText } from "@/lib/coach/actions/confirm";
import { joinMeals, planMeals } from "@/lib/coach/actions/plan-meals";
import { initialChatState, nextChatState, SUPERSEDED_COPY } from "@/lib/coach/chat-state";
import { plannedMealTitles } from "@/lib/coach/plan-report";
import { foodsWritten } from "@/lib/coach/plan-food-recheck";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { actionsInScope } from "@/lib/coach/scope";
import { turnStepWireSchemaFor } from "@/lib/coach/turn";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const mocks = vi.hoisted(() => ({ evidence: vi.fn() }));
vi.mock("@/lib/coach/suggest-policy", async (o) => ({ ...(await o<object>()), loadSuggestionEvidence: mocks.evidence }));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: async () => [] }));

const DAY = "2027-03-08", [TUE, WED, THU] = ["2027-03-09", "2027-03-10", "2027-03-11"], at = { training: { plan: undefined, today: DAY } };
const NO_RULES = { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" };
/** Their own foods, so that the food check has something to go by. */
const ports = (over: object = {}) => { const base = groundPorts(); return { ...base, ...at, searchFoods: async (...a: Parameters<typeof base.searchFoods>) => (await base.searchFoods(...a)).map((hit) => ({ ...hit, prefStatus: "eats" as const })), ...over } as unknown as typeof base; };
const read = (...stringArgs: string[]) => coachActionWireSchemaFor(DAY).safeParse({ kind: "plan_meals", stringArgs });
type Asked = { date: string; slot: string; title: string; items: { name: string; grams?: number }[] };
const asked = (date: string, title: string, items: Record<string, number>, slot = "meal-4"): Asked => ({ date, slot, title, items: Object.entries(items).map(([name, grams]) => ({ name, ...(grams ? { grams } : {}) })) });
const plan = (...meals: Asked[]) => ({ kind: "plan_meals" as const, meals });
const ground = (input: object, over: object = {}) => groundActions("u1", [input] as never, NO_RULES, ports(over));
const places = (action?: object) => ((action as { meals?: Asked[] } | undefined)?.meals ?? []).map((m) => `${m.date} ${m.slot}`);

describe("what the server reads", () => {
  const bowl = asked(TUE, "Chicken bowl", { chicken: 180, rice: 200 });
  it("reads one meal for each date, and more meals of a date in the same string", () => {
    expect(read(`${TUE} meal-4 | Chicken bowl | chicken 180; rice 200`, `${WED} meal-2 | Eggs | eggs 100 meal-4 | Salmon | salmon 160`).data)
      .toEqual(plan(bowl, asked(WED, "Eggs", { eggs: 100 }, "meal-2"), asked(WED, "Salmon", { salmon: 160 })));
  });
  it("reads the other ways to write it", () => {
    for (const line of [`${TUE} | meal-4 | Chicken bowl | chicken 180; rice 200`, `${TUE} (Tue) Meal 4: Chicken bowl | chicken 180 g, rice 200 g`, `meal-4 ${TUE} | Chicken bowl | chicken: 180g / rice = 200g`,
      `Tuesday ${TUE}, dinner (meal 4) | Chicken bowl | 180 g chicken + 200 g of rice`, `${TUE} meal-4 | Chicken bowl | chicken 180 and rice 200`]) expect(read(line).data, line).toEqual(plan(bowl));
    expect(read(`${TUE} meal-4 | Rice | Rice, white, cooked 200; milk, 2% 250; 7 Up 100`).data).toEqual(plan(asked(TUE, "Rice", { "Rice, white, cooked": 200, "milk, 2%": 250, "7 Up": 100 })));
    expect(read(`${TUE} meal-4 | Beef | 90/10 beef 150; milk 2% 250 g; 2 g salt.`).data).toEqual(plan(asked(TUE, "Beef", { "90/10 beef": 150, "milk 2%": 250, salt: 2 })));
    for (const foods of ["chicken 180; rice 200", "chicken 180 | rice 200", "180 g chicken | rice 200."]) expect(read(`${TUE} meal-4 | ${foods}`).data, `${foods}: the name comes from the foods`).toEqual(plan({ ...bowl, title: "Chicken & rice" }));
  });
  it("does not take a meal number out of a title for the meal", () => {
    for (const [head, title] of [["meal-4 | One-pan meal 2", "One-pan meal 2"], ["meal-4 | Meal 4: Chicken bowl", "Chicken bowl"], ["(tomorrow) meal-4 | Bowl", "Bowl"], ["dinner 18:00 meal-4 | Bowl", "Bowl"]]) expect(read(`${TUE} ${head} | chicken 180; rice 200`).data, head).toEqual(plan({ ...bowl, title }));
    expect(read(`${TUE}T18:00 meal-4 | Chicken bowl | chicken 180; rice 200\nmeal 2 | Eggs | eggs 100`).data).toEqual(plan(bowl, asked(TUE, "Eggs", { eggs: 100 }, "meal-2")));
  });
  it("does not lose a date that has no meal of its own", () => {
    const chili = (date: string) => asked(date, "Chili", { beef: 150 }), line = `${WED} meal-4 | Chili | beef 150`;
    expect(read(`${TUE} | Bowl | chicken 180 | ${line}`).data).toEqual({ ...plan(chili(WED)), left: [{ place: "a meal on Tue, Mar 9", why: "I could not read which day and which meal it is for" }] });
    for (const both of [`${TUE}, ${line}`, `${TUE} and ${line}`, `${TUE} meal-4, ${line}`, `${TUE} meal-4 / ${line}`]) expect(read(both).data, both).toEqual(plan(chili(TUE), chili(WED)));
    for (const both of ["meal-2, meal-4", "meal-2 and meal-4", "Meal 2/Meal 4"]) expect(read(`${TUE} ${both} | Chili | beef 150`).data, both).toEqual(plan(asked(TUE, "Chili", { beef: 150 }, "meal-2"), chili(TUE)));
  });
  it("keeps each meal on its own day, and says which one has no foods or no meal", () => {
    const chili = asked(WED, "Chili", { beef: 150 }), line = `${WED} meal-4 | Chili | beef 150`, eggs = asked(TUE, "Eggs", { eggs: 100 }, "meal-2");
    expect(read(`${TUE} meal-2, ${line}`).data).toEqual(plan({ ...chili, date: TUE, slot: "meal-2" }, chili));
    const foods = "I could not read its foods in grams", which = "I could not read which day and which meal it is for";
    expect(read(`${WED} meal-1\nmeal-4 | Chili | beef 150`).data).toEqual({ ...plan(chili), left: [{ place: "Meal 1 on Wed, Mar 10", why: foods }] });
    expect(read(`${TUE} meal-4 | Salad ${line}`).data).toEqual({ ...plan(chili), left: [{ place: "Meal 4 on Tue, Mar 9", why: foods }] });
    expect(read(`${TUE} | Salad | ${line}`).data).toEqual({ ...plan(chili), left: [{ place: "a meal on Tue, Mar 9", why: which }] });
    expect(read(`${TUE} | Bowl | chicken 180 g | meal-2 | Eggs | eggs 100`).data).toEqual({ ...plan(eggs), left: [{ place: "a meal on Tue, Mar 9", why: which }] });
    expect(read(`${TUE} Meal 4: rice 200, Meal 2: eggs 100`).data).toEqual(plan(asked(TUE, "Rice", { rice: 200 }), eggs));
  });
  it("reads more meals of one date without bars, and never mixes their foods", () => {
    const oats = asked(TUE, "Oats & milk", { oats: 60, milk: 200 }, "meal-1"), dinner = asked(TUE, "Chicken & rice", { chicken: 180, rice: 200 });
    for (const sep of ["\n", ". ", "; ", ", ", "\n- ", " | "]) for (const [a, b] of [["meal-1 ", "meal-4 "], ["Meal 1: ", "Meal 4: "]]) {
      const text = `${TUE} ${a}oats 60 g, milk 200 g${sep}${b}chicken 180 g, rice 200 g`; expect(read(text).data, text).toEqual(plan(oats, dinner));
    }
    expect(read(`${TUE} meal-1 Oats: oats 60 g, milk 200 g, meal-4 Chicken: chicken 180 g, rice 200 g`).data).toEqual(plan({ ...oats, title: "Oats" }, { ...dinner, title: "Chicken" }));
    expect(read(`${TUE} meal-4 | Bowl\n- chicken 180 g\n- rice 200 g`).data).toEqual(plan({ ...dinner, title: "Bowl" }));
    expect(read(`${TUE} meal-4 | Leftovers of meal-2 | chicken 180; rice 200`).data).toEqual({ ...plan(), left: [{ place: "Meal 4 on Tue, Mar 9", why: "I could not read its foods in grams" }] });
    expect(read(`${TUE} meal-4 | One-pan meal 2 | chicken 180; rice 200`).data).toEqual(plan({ ...dinner, title: "One-pan meal 2" }));
  });
  it("puts a meal with another weekday or month day on no date", () => {
    for (const other of ["Wed meal-1", "Mar 10 meal-1", "Wednesday, March 10, meal-1"]) expect(read(`${TUE} meal-4 | A | chicken 180 g | ${other} | B | eggs 100 g`).data, other)
      .toEqual({ ...plan(asked(TUE, "A", { chicken: 180 })), left: [{ place: "one meal", why: "I could not read which day and which meal it is for" }] });
    for (const same of ["Tue meal-1", "March 9, meal-1"]) expect(read(`${TUE} (Mar 9) meal-4 | A | chicken 180 g | ${same} | B | eggs 100 g`).data, same).toEqual(plan(asked(TUE, "A", { chicken: 180 }), asked(TUE, "B", { eggs: 100 }, "meal-1")));
  });
  const FOODS = "I could not read its foods in grams", WHICH = "I could not read which day and which meal it is for", one = { place: "one meal", why: WHICH };
  const chili = (date: string, slot = "meal-4") => asked(date, "Chili", { beef: 150, beans: 200 }, slot), CHILI = "| Chili | beef 150 g; beans 200 g", no = (slot: number, day = "Tue, Mar 9") => ({ place: `Meal ${slot} on ${day}`, why: FOODS });
  it("never gives a meal the foods of the next one", () => {
    for (const first of ["meal-1\n", "meal-1 |\n", "meal-1 | ", "meal-1 breakfast\n"]) expect(read(`${TUE} ${first}${TUE} meal-4 ${CHILI}`).data, first).toEqual({ ...plan(chili(TUE)), left: [no(1)] });
    expect(read(`${TUE} meal-1\n${TUE} meal-2\n${TUE} meal-4 ${CHILI}`).data).toEqual({ ...plan(chili(TUE)), left: [no(1), no(2)] });
    expect(read(`meal-4 ${TUE}\nmeal-4 ${WED} ${CHILI}`).data).toEqual({ ...plan(chili(WED)), left: [no(4)] });
    for (const day of [TUE, WED]) expect(read(`${TUE}, ${WED} meal-1, ${day} meal-4 ${CHILI}`).data, "one day comes back").toEqual(plan(chili(TUE, "meal-1"), chili(WED, "meal-1"), chili(day)));
    expect(read(`${TUE}, ${WED} | ${TUE} meal-4 ${CHILI}`).data).toEqual({ ...plan(chili(TUE)), left: ["Tue, Mar 9", "Wed, Mar 10"].map((d) => ({ place: `a meal on ${d}`, why: WHICH })) });
    for (const again of [`${TUE}\n${TUE} meal-4`, `${TUE} meal-4 | ${TUE} meal-4`, `meal-4 | ${TUE}`, `${TUE} meal-4 | dinner on ${TUE}`, `${TUE} meal-4, ${TUE} meal-4`, `${TUE} 18:00 | meal-4`, `${TUE} | Day 2 | meal-4`]) expect(read(`${again} ${CHILI}`).data, again).toEqual(plan(chili(TUE)));
  });
  it("fills a range of days or meals, and guesses none", () => {
    for (const to of [" - ", "–", "/", "...", " to ", " through "]) expect(read(`${TUE}${to}2027-03-12 meal-4 ${CHILI}`).data, to).toEqual(plan(...[TUE, WED, THU, "2027-03-12"].map((d) => chili(d))));
    expect(read(`from ${TUE} to ${WED} meal-4 ${CHILI}`).data).toEqual(plan(chili(TUE), chili(WED))); expect(read(`${TUE} meal-2 to meal-4 ${CHILI}`).data).toEqual(plan(chili(TUE, "meal-2"), chili(TUE, "meal-3"), chili(TUE)));
    for (const [from, to] of [[THU, TUE], [TUE, "2027-06-09"], ["2027-02-30", "2027-03-03"], [TUE, "2027-03-32"]]) expect(read(`${from} - ${to} meal-4 ${CHILI}`).data, `${from} ${to}`).toEqual({ ...plan(), left: [one] });
  });
  it("does not move a meal to the one that its words name", () => {
    for (const words of [`Leftovers of ${WED} meal-2 | beef 150 g`, `Leftover chili | from meal-2: beef 150 g; beans 200 g`, `Leftover chili | from ${WED}: beef 150 g; beans 200 g`, `Leftover chili | beef from ${WED} 150 g`, `Chili | beef 150 g (same as ${WED} meal-2)`]) expect(read(`${TUE} meal-4 | ${words}`).data, words).toEqual({ ...plan(), left: [no(4)] });
    expect(read(`${TUE} meal-4 ${CHILI}; from ${WED} to ${THU} meal-2 ${CHILI}`).data, "a new meal").toEqual(plan(chili(TUE), chili(WED, "meal-2"), chili(THU, "meal-2")));
    expect(read(`Week of ${DAY}\n${TUE} meal-4 ${CHILI}`).data).toEqual(plan(chili(TUE))); expect(read(`Leftovers of ${TUE} meal-2 ${CHILI}`).data).toEqual({ ...plan(), left: [one] });
  });
  it("puts a meal on the day before it only when nothing says another day", () => {
    const first = asked(TUE, "A", { chicken: 180 }), eggs = asked(TUE, "Eggs", { eggs: 100 }, "meal-1"), EGGS = "| Eggs | eggs 100 g", next = (between: string, after = " ") => read(`${TUE} meal-4 | A | chicken 180 g${between}meal-1${after}${EGGS}`).data;
    for (const sep of ["; ", ", ", "\n"]) {
      for (const day of ["tomorrow ", "Next day: ", "Day 2 ", "Day 9 ", "10 Mar ", "9 April ", "10 March: ", "Mar 10th, ", "Weds ", "today ", "Tue, Mar 10: "]) expect(next(sep + day), sep + day).toEqual({ ...plan(first), left: [one] });
      for (const day of ["the day after ", "3/10 ", "3-10 ", "10th ", "Wed 10 ", "Wed 30 ", "New Year's Eve ", "week 2 "]) expect(next(sep + day), sep + day).toEqual({ ...plan(), left: [no(4), one] });
      for (const day of ["", "Tue ", "9 Mar: ", "and for breakfast at 07:30 "]) expect(next(sep + day), sep + day).toEqual(plan(first, eggs));
    }
    for (const after of [" tomorrow ", " (Wed) ", " | Day 2 ", " Breakfast | Wed "]) expect(next("; ", after), after).toEqual({ ...plan(first), left: [one] });
    expect(next(`; tomorrow meal-2 ${EGGS}; `), "nor the meal after that one").toEqual({ ...plan(first), left: [one, one] });
    expect(read(`${TUE} meal-4 | Bad | yogurt; meal-1 ${EGGS}`).data).toEqual({ ...plan(), left: [no(4), one] }); expect(read(`${TUE} meal-4 | A\nmeal-1 ${EGGS}`).data).toEqual({ ...plan(eggs), left: [no(4)] });
    for (const day of [`${TUE} Rest day\n`, `${TUE} Day 2 `, `${TUE}: rest, `]) expect(read(`${day}meal-1 ${EGGS}`).data, day).toEqual(plan(eggs));
  });
  it("plans nothing when the day or the place comes after the foods", () => {
    expect(read(`beef 150 g for ${TUE} meal-4\neggs 100 g for ${WED} meal-2`).data).toEqual({ ...plan(), left: [no(4), no(2, "Wed, Mar 10")] });
    for (const sep of ["\n", "; "]) expect(read(`meal-4 ${CHILI} on ${TUE}${sep}meal-2 | Eggs | eggs 100 g on ${WED}`).data, sep).toMatchObject({ meals: [] });
    expect(read(`${TUE} meal-4 ${CHILI}\nmeal-2 | Eggs | eggs 100 g on ${WED}\nmeal-1 ${CHILI}`).data).toMatchObject({ meals: [chili(TUE), { ...asked(TUE, "Eggs", { eggs: 100 }, "meal-2") }], left: [{ place: "a meal on Wed, Mar 10", why: WHICH }, one] });
    expect(read(`meal-4 ${CHILI}\n${WED} meal-4 ${CHILI}`).data).toEqual({ ...plan(chili(WED)), left: [one] });
  });
  it("knows a food that starts with the name of a meal or a day", () => {
    for (const food of ["lunch meat", "breakfast sausage", "sun dried tomatoes", "dinner rolls"]) expect((read(`${TUE} meal-4 ${food} 80 g; bread 60 g`).data as { meals: Asked[] }).meals[0]?.items[0], food).toEqual({ name: food, grams: 80 });
  });
  it("never turns a food that it cannot read into the title", () => {
    for (const bad of ["satay sauce 2 tbsp | salmon 160 g", "2 eggs | oats 60 g", "eggs 2 | oats 60 g", "mushrooms 1 cup | rice 200 g", "chicken 180 with satay | rice 200 g", "Chicken bowl 650 | chicken 180; rice 200", "Pasta 650 | pasta 180"])
      expect(read(`${TUE} meal-4 | ${bad}`).data, bad).toEqual({ ...plan(), left: [{ place: "Meal 4 on Tue, Mar 9", why: "I could not read its foods in grams" }] });
    expect(read(`${TUE} meal-4 | chicken ~180 | rice 200 g`).data).toEqual(plan(asked(TUE, "Chicken & rice", { chicken: 180, rice: 200 })));
    expect(read(`${TUE} meal-4 | Bowl 650 kcal | chicken 180 g`).data).toEqual(plan(asked(TUE, "Bowl 650 kcal", { chicken: 180 })));
  });
  it("takes no amount for grams that is none, and keeps the other meals", () => {
    const foods = "I could not read its foods in grams", which = "I could not read which day and which meal it is for", four = { place: "Meal 4 on Tue, Mar 9", why: foods };
    for (const bad of ["2 eggs", "steak 6 oz", "250 ml milk", "rice 1 cup", "chicken 5000", "chicken 100; 2 eggs", "chicken 100 g rice 200", "olive oil 5 rice 200", "chicken 180; protein 45 g", "calories 650", "eggs x2", "eggs 3; oats 60", "salmon 160 (baked)", "chicken 180 rice 200", "chicken 180/rice 200", "chicken 180+rice 200", "chicken 180&rice 200", "chicken 180-rice 200", "eggs 6; oats 60", "almonds 10; oats 60", "a 29; b 29; c 29; d 29; e 29; f 29; g 29; h 29; i 29"]) expect(read(`${TUE} meal-4 | Bad | ${bad} meal-2 | Eggs | eggs 100`).data, bad)
      .toEqual({ ...plan(asked(TUE, "Eggs", { eggs: 100 }, "meal-2")), left: [four] });
    expect(read(`${TUE} meal-4 | Chicken bowl`).data).toEqual({ ...plan(), left: [four] });
    expect(read(`${TUE} dinner | Bowl | rice 100`).data).toEqual({ ...plan(), left: [{ place: "a meal on Tue, Mar 9", why: which }] });
    for (const bad of ["2027-02-30 meal-4 | Bowl | rice 100", "meal-4 | Bowl | rice 100"]) expect(read(bad).data, bad).toEqual({ ...plan(), left: [{ place: "one meal", why: which }] });
  });
  it("does not lose the answer to a food card with no grams beside it", () => {
    const step = (name: string) => turnStepWireSchemaFor(DAY).safeParse({ kind: "final", text: "Ready.", suggestions: [{ name, grams: 0 }], actions: [{ kind: "plan_meals", stringArgs: [`${TUE} meal-4 | Chicken bowl | chicken 180; rice 200`] }] });
    expect(step("Chicken").data).toEqual({ kind: "final", text: "Ready.", actions: [plan(bowl)] }); expect(step("salmon").success).toBe(false);
  });
  it("takes a longer list than it was asked for, up to 21 meals, and an empty one for no wish", () => {
    const days = Array.from({ length: 24 }, (_, i) => `2027-03-${String(i + 8).padStart(2, "0")} meal-4 | Rice | rice 100`), out = read(...days).data as { meals: Asked[]; left: object[] };
    expect([out.meals.length, out.left]).toEqual([21, ["Mon, Mar 29", "Tue, Mar 30", "Wed, Mar 31"].map((d) => ({ place: `Meal 4 on ${d}`, why: "I can plan 21 meals at once" }))]);
    expect([read("", " ").success, coachActionWireSchemaFor(DAY).safeParse({ kind: "plan_meals" }).success]).toEqual([false, false]);
  });
});

describe("what the server finds for it", () => {
  it("gives every food its record, in the order of the days, and looks a food up once", async () => {
    const searchFoods = vi.fn(ports().searchFoods), wish = plan(asked(WED, "Salmon", { salmon: 160, chicken: 50 }), asked(TUE, "Chicken", { chicken: 180 }), asked(TUE, "Chicken", { chicken: 90 }, "meal-2"));
    const { actions, clarifications } = await ground(wish, { searchFoods });
    expect(clarifications).toEqual([]); expect(places(actions[0])).toEqual([`${TUE} meal-2`, `${TUE} meal-4`, `${WED} meal-4`]);
    expect(actions[0]).toMatchObject({ kind: "plan_meals", actionId: "g1", flagged: [], meals: [{ items: [{ grams: 90 }] }, { items: [{ name: "chicken", grams: 180, kcalPer100g: 165, verdict: "allowed", foodRefId: expect.any(String) }] }, { title: "Salmon" }] });
    expect(new Set(searchFoods.mock.calls.map(([, name]) => name)).size).toBe(searchFoods.mock.calls.length); expect(planMeals.replay.safeParse(actions[0]).success).toBe(true);
  });
  it("leaves out a meal that it cannot place, with one sentence for each reason", async () => {
    const chicken = { chicken: 100 }, out = await ground(plan(asked("2027-03-07", "Chicken", chicken), asked(DAY, "Chicken", chicken), asked(TUE, "Chicken", chicken), asked(TUE, "Salmon", { salmon: 100 }),
      asked(WED, "Mystery", { mystery: 100, chicken: 50 }), asked(THU, "Mystery", { mystery: 50 }), asked("2027-04-07", "Chicken", chicken), asked("2027-04-08", "Chicken", chicken)));
    expect(places(out.actions[0])).toEqual([DAY, TUE, "2027-04-07"].map((d) => `${d} meal-4`)); expect(out.actions[0]).toMatchObject({ meals: [{}, { title: "Chicken" }, {}] });
    expect(out.clarifications).toEqual(["I left out Meal 4 on Sun, Mar 7: that day is over.", "I left out Meal 4 on Tue, Mar 9: it got two meals, so I kept the first one.", "I left out Meal 4 on Thu, Apr 8: I can plan 30 days ahead.",
      "I left out Meal 4 on Wed, Mar 10; Meal 4 on Thu, Mar 11: I found no clear match with full nutrition facts for mystery."]);
  });
  it("finds the foods of a long week too", async () => {
    const dates = Array.from({ length: 16 }, (_, i) => `2027-03-${10 + i}`), out = await ground(plan(...dates.map((d) => asked(d, "Chicken", { chicken: 100 })))); expect([places(out.actions[0]), out.clarifications]).toEqual([dates.map((d) => `${d} meal-4`), []]);
  });
  it("needs full nutrition facts, and gives no action when no meal is left", async () => {
    const bare = async () => [{ ...(await groundPorts().searchFoods("u1", "chicken", 1))[0], fatPer100g: null }];
    expect(await ground(plan(asked(TUE, "Chicken", { chicken: 100 })), { searchFoods: bare })).toMatchObject({ actions: [], clarifications: ["I left out Meal 4 on Tue, Mar 9: I found no clear match with full nutrition facts for chicken."] });
    expect(await ground({ ...plan(), left: [{ place: "one meal", why: "I could not read it" }] })).toMatchObject({ actions: [], clarifications: ["I left out one meal: I could not read it."] });
  });
});

describe("one preview for all of them", () => {
  const one = (date: string, over: object = {}) => ({ ...asked(date, "Chicken", { chicken: 100 }), kind: "set_slot_meal", date: undefined, from: date, ...over }), water = { kind: "log_water" };
  it("joins meals that each came for one date", () => {
    const [a, b] = [asked(TUE, "Chicken", { chicken: 100 }), asked(WED, "Chicken", { chicken: 100 })];
    expect(joinMeals([water, one(TUE), one(WED, { through: WED })], DAY)).toEqual([water, plan(a, b)]);
    expect(joinMeals([plan(a), { ...plan(), left: [{ place: "one meal", why: "x" }] }, plan(b)], DAY)).toEqual([{ ...plan(a, b), left: [{ place: "one meal", why: "x" }] }]);
  });
  it("leaves alone what is no plan for several days", () => {
    for (const list of [[one(TUE)], [one(TUE), one(TUE, { slot: "meal-2" })], [one(TUE), one(WED, { through: THU })], [one("2027-03-07"), one(TUE)], [one(TUE), one("2027-04-08")], [one(TUE), one(WED, { weekdays: [3] })], [one(TUE), one(WED), one(WED, { title: "Salmon" })], [one(TUE), one(WED, { title: undefined })], [plan(asked(TUE, "Chicken", { chicken: 1 }))]] as { kind: string }[][]) expect(joinMeals(list, DAY)).toEqual(list);
    const many = Array.from({ length: 11 }, (_, i) => asked(`2027-03-${10 + i}`, "Chicken", { chicken: 100 })), long = [plan(...many), plan(...many)]; expect(joinMeals(long, DAY), "more than one plan holds").toEqual(long);
  });
  const item = (name: string, grams: number) => ({ name, grams, foodRefId: `ref-${name}`, catalogFoodRevisionId: 1, kcalPer100g: 200, proteinPer100g: 10, carbsPer100g: 10, fatPer100g: 5, verdict: "allowed" });
  const week = (dates: string[], slots = ["meal-4"], actionId = "w1") => ({ kind: "plan_meals", actionId, flagged: [], meals: dates.flatMap((date) => slots.map((slot) => ({ date, slot, title: "Chicken rice bowl", items: [item("chicken", 150), item("rice", 200)] }))) }) as unknown as CoachAction;
  it("says every meal before the tap, and waits for it", () => {
    const two = week([TUE, WED]), oneDay = week([TUE], ["meal-2", "meal-4"]), card = planMeals.card as unknown as { title: (a: CoachAction) => string; lines: (a: CoachAction) => object[] };
    expect([two, oneDay, week([TUE])].map((a) => [needsConfirmation(a), proposalTitle(a)])).toEqual([[true, "2 meals on 2 days"], [true, "2 meals on 1 day"], [true, "1 meal on 1 day"]]);
    expect(proposalLines(two)).toEqual(["This takes the place of what is planned there."]); expect([card.title(two), card.title(week([TUE]))]).toEqual(["Planned 2 meals", "Planned 1 meal"]);
    expect(card.lines(two)).toEqual(["Tue, Mar 9", "Wed, Mar 10"].map((d) => ({ name: `${d}, meal 4: Chicken rice bowl`, detail: "700 kcal · chicken 150 g, rice 200 g", grams: null })));
    expect(waitingText("Two dinners.", [two])).toBe("Two dinners. Nothing is saved until you tap Confirm."); expect(plannedMealTitles([two])).toHaveLength(2); expect(foodsWritten(two)?.map((f) => f.name)).toEqual(["chicken", "rice"]);
  });
  it("shows the foods while it waits, and the names of the meals after that", () => {
    const html = (status: string) => renderToStaticMarkup(createElement(CoachActionCard, { action: week([TUE, WED]), status, canUndo: false, onRetry: () => {}, onUndo: () => {} } as never)), detail = "700 kcal · chicken 150 g, rice 200 g";
    expect(html("proposed").split(detail)).toHaveLength(3); expect(html("applied")).not.toContain(detail); for (const status of ["proposed", "applied"]) expect(html(status).split("meal 4: Chicken rice bowl"), status).toHaveLength(3);
  });
  const turn = (state: Parameters<typeof nextChatState>[0], id: string, seq: number, action: CoachAction) => nextChatState(state, { type: "turn", response: { threadId: "t1", suggestions: [], actions: [action], draft: null, deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "m" }, messages: [{ id, role: "assistant", content: "Ready.", seq }] } });
  it("drops an older preview only when it plans all of its meals", () => {
    const states = (first: CoachAction, second: CoachAction) => turn(turn(initialChatState("t1"), "m1", 2, first), "m2", 4, second).actions.map((e) => e.status), series = { kind: "set_slot_meal", actionId: "s1", flagged: [], slot: "meal-4", title: "Eggs", items: [], from: TUE, dates: [TUE, WED] } as unknown as CoachAction;
    expect([states(week([TUE, WED]), week([TUE, WED, THU], undefined, "w2")), states(series, week([TUE, WED])), states(week([TUE, WED]), series)]).toEqual([["dismissed", "proposed"], ["dismissed", "proposed"], ["dismissed", "proposed"]]);
    expect([states(week([TUE, WED, THU]), week([TUE], undefined, "w2")), states(week([TUE]), week([TUE], ["meal-2"], "w2"))]).toEqual([["proposed", "proposed"], ["proposed", "proposed"]]);
  });
  const done = (state: Parameters<typeof nextChatState>[0], ...ids: string[]) => ids.reduce((s, actionId) => nextChatState(s, { type: "action_applied", actionId }), state), start = (...actions: CoachAction[]) => actions.reduce((s, a, i) => turn(s, `m${i}`, 2 * i + 2, a), initialChatState("t1"));
  const act = (kind: string, actionId: string, date: string, over: object = {}) => ({ kind, actionId, flagged: [], slot: "meal-4", date, item: item("rice", 50), ...over }) as unknown as CoachAction, salmon = (actionId: string, ...dates: string[]) => act("set_slot_meal", actionId, dates[0], { title: "Salmon", items: [], from: dates[0], through: dates.at(-1), dates });
  const datesOf = (a: CoachAction) => (a as { dates?: string[] }).dates ?? places(a).map((p) => p.slice(0, 10)), LEFT = "left out here, because you changed it after this.";
  it("takes a meal that the person changed after the preview out of it, once that is saved", () => {
    const state = start(week([TUE, WED, THU]), salmon("s1", TUE), act("add_slot_item", "s2", WED)); expect(state.actions.map((e) => e.status)).toEqual(["proposed", "pending", "pending"]); expect(datesOf(state.actions[0].action)).toEqual([TUE, WED, THU]);
    const [first] = done(state, "s1", "s2").actions; expect(datesOf(first.action)).toEqual([THU]); expect(first.reason).toBe(`Meal 4 on Tue, Mar 9: ${LEFT} Meal 4 on Wed, Mar 10: ${LEFT}`);
    const all = done(turn(done(state, "s1", "s2"), "m9", 20, salmon("s3", THU)), "s3").actions[0]; expect([all.status, all.reason]).toEqual(["dismissed", SUPERSEDED_COPY]);
    for (const kind of ["add_slot_item", "remove_slot_item", "set_slot_item", "skip_slot", "restore_slot"]) for (const older of [week([TUE, WED]), salmon("w1", TUE, WED)]) { const [e] = done(start(older, act(kind, "x1", WED)), "x1").actions; expect([e.status, datesOf(e.action)], kind).toEqual(["proposed", [TUE]]); }
  });
  it("keeps the whole preview when the newer change fails or is dismissed", () => {
    const failed = nextChatState(start(week([TUE, WED]), salmon("s1", TUE)), { type: "action_failed", actionId: "s1", reason: "Connect and try again." }), dismissed = nextChatState(start(week([TUE, WED]), week([TUE], undefined, "w2")), { type: "action_dismiss", actionId: "w2" });
    for (const state of [failed, dismissed, start(week([TUE]), salmon("s1", TUE))]) expect(state.actions[0]).toEqual({ ...state.actions[0], status: "proposed", action: week(datesOf(state.actions[0].action)) }); expect(datesOf(failed.actions[0].action)).toEqual([TUE, WED]); expect(failed.actions[0].reason).toBeUndefined();
  });
  it("does the same for one that failed and can be tried again, and for one of the same answer", () => {
    let state = start(week([TUE, WED]), salmon("s1", TUE)); for (const type of ["action_confirm", "action_failed"] as const) state = nextChatState(state, { type, actionId: "w1", reason: "Connect and try again." } as never);
    const [e] = done(state, "s1").actions; expect([e.status, datesOf(e.action), e.reason]).toEqual(["failed", [WED], `Connect and try again. Meal 4 on Tue, Mar 9: ${LEFT}`]);
    expect(nextChatState(done(state, "s1"), { type: "action_retry", actionId: "w1" }).actions[0]).toMatchObject({ status: "pending", confirmed: true, action: { meals: [{ date: WED }] } });
    const undoFailed = nextChatState(done(start(week([TUE, WED])), "w1"), { type: "action_applied", actionId: "w1", token: { kind: "plan_meals", dates: [] } }), kept = nextChatState(undoFailed, { type: "action_failed", actionId: "w1", reason: "Undo did not finish." });
    expect(datesOf(done(turn(kept, "m5", 9, salmon("s1", TUE)), "s1").actions[0].action), "its Undo needs all of it").toEqual([TUE, WED]);
    const both = nextChatState(initialChatState("t1"), { type: "turn", response: { threadId: "t1", suggestions: [], actions: [act("skip_slot", "s1", TUE), week([TUE, WED])], draft: null, deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "m" }, messages: [{ id: "m1", role: "assistant", content: "Ready.", seq: 2 }] } });
    expect(datesOf(done(both, "s1").actions[1].action)).toEqual([WED]);
  });
  it("leaves alone what came later, what runs or is done, and another food for the same meal", () => {
    expect(datesOf(done(start(salmon("s1", TUE), week([TUE, WED])), "s1").actions[1].action)).toEqual([TUE, WED]);
    const composed = [salmon("s1", TUE), week([TUE, WED])].reduce((s, action) => nextChatState(s, { type: "compose_action", action, messageId: null }), initialChatState("t1")); expect(datesOf(done(composed, "s1").actions[1].action)).toEqual([TUE, WED]);
    expect(turn(done(start(week([TUE, WED])), "w1"), "m2", 4, week([TUE, WED], undefined, "w2")).actions[0], "one that is done stays").toMatchObject({ status: "applied", action: week([TUE, WED]) });
    const runs = nextChatState(start(week([TUE, WED]), salmon("s1", TUE)), { type: "action_confirm", actionId: "w1" }); for (const s of [runs, done(runs, "w1")]) expect(datesOf(done(s, "s1").actions[0].action)).toEqual([TUE, WED]);
    const egg = nextChatState(start(act("add_slot_item", "a1", TUE), act("add_slot_item", "a2", TUE)), { type: "action_failed", actionId: "a1", reason: "Try again." }); expect(done(egg, "a2").actions[0]).toMatchObject({ status: "failed", reason: "Try again." });
  });
  it("still shows the day and waits for a tap when a series has one day left", () => {
    const left = done(start(salmon("w1", TUE, WED), salmon("s1", WED)), "s1").actions[0].action; expect(datesOf(left)).toEqual([TUE]); expect([needsConfirmation(left), proposalTitle(left)]).toEqual([true, "Meal 4 on 1 day: Salmon"]);
    expect(proposalLines(left)).toEqual(["Tue, Mar 9", "It takes the place of what is planned there."]); expect([needsConfirmation(salmon("s2", TUE)), proposalTitle(salmon("s2", TUE))]).toEqual([false, null]);
  });
  it("shows on the card what was left out, and what an Undo left alone", () => {
    const html = (e: object) => renderToStaticMarkup(createElement(CoachActionCard, { ...e, canUndo: false, onRetry: () => {}, onUndo: () => {} } as never)), action = week([TUE, WED]), note = "1 of 2 meals are what they were before.";
    const asks = turn(turn(initialChatState("t1"), "m1", 2, action), "m2", 4, { kind: "remove_slot_item", actionId: "r1", flagged: [], slot: "meal-4", date: TUE, name: "rice" } as unknown as CoachAction), waits = done(asks, "r1").actions[0];
    expect(html(waits)).toContain("Meal 4 on Tue, Mar 9: left out here"); expect(html(waits)).not.toContain("Tue, Mar 9, meal 4");
    let state = turn(initialChatState("t1"), "m1", 2, action); state = nextChatState(state, { type: "action_applied", actionId: "w1", token: { kind: "plan_meals", dates: [] } }); state = nextChatState(state, { type: "action_undo_started", actionId: "w1" });
    const undone = nextChatState(state, { type: "action_undone", actionId: "w1", note }).actions[0]; expect(undone).toMatchObject({ status: "undone", reason: note }); expect(html(undone)).toContain(note); expect(nextChatState(state, { type: "action_undone", actionId: "w1" }).actions[0].reason).toBeUndefined();
  });
  it("leaves the preview as it is for a mark, a log and another meal", () => {
    const first = week([TUE, WED]);
    for (const other of [{ kind: "mark_eaten", date: TUE, slot: "meal-4" }, { kind: "add_slot_item", date: TUE, slot: "meal-2", item: item("rice", 50) }, { kind: "log_water", date: TUE }]) expect(done(start(first, { ...other, actionId: "o1", flagged: [] } as unknown as CoachAction), "o1").actions[0], other.kind).toMatchObject({ status: "proposed", action: first });
  });
  it("is for Today and the main coach, and the model is told how", () => {
    const kept = (scope: object) => actionsInScope([{ kind: "plan_meals" as const }], scope as never).length;
    expect([kept({ kind: "global" }), kept({ kind: "page", page: "today" }), kept({ kind: "page", page: "foods" }), kept({ kind: "component", slotId: "meal-2", date: DAY })]).toEqual([1, 1, 0, 0]);
    const prompt = buildSystemPrompt({ today: DAY, constraints: NO_RULES }); expect(prompt).toContain("plan_meals { stringArgs: [...meals] } — a different meal on each of several dates"); expect(prompt).toContain(`Mon ${DAY}, Tue ${TUE}, Wed ${WED}`);
  });
  it("does not mark a meal as eaten that the same answer plans anew", async () => {
    const mark = { kind: "mark_eaten", date: DAY, slot: "meal-4" }, both = (meals: Asked[]) => groundActions("u1", [mark, plan(...meals)] as never, NO_RULES, ports()).then((out) => out.actions.map((a) => a.kind));
    expect(await both([asked(DAY, "Chicken", { chicken: 100 })])).toEqual(["plan_meals"]); expect(await both([asked(TUE, "Chicken", { chicken: 100 }), asked(DAY, "Chicken", { chicken: 100 }, "meal-2")])).toEqual(["mark_eaten", "plan_meals"]);
  });
});

describe("what the answer says", () => {
  const fact = (over: object = {}) => ({ allergenTags: [], allergenEvidence: {}, checkedAllergens: [], ingredientsText: null, foodName: null, foodBrand: null, policyCategories: [], facets: { human_food: { p: 0.99 } }, noCook: null, onEatsList: false, onAvoidList: false, role: null, ...over });
  beforeEach(() => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    mocks.evidence.mockResolvedValue({ status: "ready", preferenceFlags: [], byIdentity: new Proxy({}, { get: () => fact() }) });
  });
  afterEach(() => { vi.unstubAllEnvs(); });
  const turn = async (user: string, text: string, actions: object[], scope?: object) => {
    const generate = vi.fn().mockResolvedValue({ kind: "final", text, actions }), request = { threadId: null, messageId: crypto.randomUUID(), text: "plan different dinners for the next days", now: `${DAY}T18:00:00.000Z`, tz: "UTC", ...(scope ? { scope } : {}) };
    const out = await runFakeTurn(makeFakeDb({}).client, user, request as never, { generate: generate as never, verifyReply: async () => ({ flagged: false, p: 0 }),
      ports: { ...emptyCoachPorts, ...ports(), dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0 }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
    return { calls: generate.mock.calls.length, planned: out.actions.map(places), said: out.messages.findLast((m) => m.role === "assistant")!.content };
  };
  const READY = "2 dinners are ready. Tap Confirm to save them.", meals = (...lines: string[]) => ({ kind: "plan_meals", stringArgs: lines }), chicken = (date: string) => `${date} meal-4 | Chicken | chicken 150`;
  it("hands the week over in one answer, also when the model wrote one action for each day", async () => {
    expect(await turn("u-p1", READY, [meals(chicken(TUE), `${WED} meal-4 | Salmon | salmon 160`)])).toEqual({ calls: 1, planned: [[`${TUE} meal-4`, `${WED} meal-4`]], said: READY });
    const day = (from: string) => ({ kind: "set_slot_meal", from, slot: "meal-4", title: "Chicken", items: [{ name: "chicken", grams: 150 }] });
    expect(await turn("u-p2", READY, [day(TUE), day(WED), day(THU)])).toEqual({ calls: 1, planned: [[TUE, WED, THU].map((d) => `${d} meal-4`)], said: READY });
  });
  it("says which meals are missing, and why, instead of the words that claim them all", async () => {
    for (const [i, text] of [READY, "Shall I plan the lunches too?"].entries()) {
      const out = await turn(`u-p3${i}`, text, [meals(chicken(TUE), `${WED} meal-4 | Mystery | mystery 100`, `${THU} meal-4 | Eggs | 2 eggs`)]); expect(out.planned).toEqual([[`${TUE} meal-4`]]); expect(out.said).not.toContain(text);
      expect(out.said).toContain("I have the other meal ready."); expect(out.said).toContain("I left out Meal 4 on Wed, Mar 10: I found no clear match with full nutrition facts for mystery."); expect(out.said).toContain("I left out Meal 4 on Thu, Mar 11: I could not read its foods in grams.");
    }
  });
  it("keeps a question of the model only when the whole week is there", async () => {
    const text = "Shall I plan the lunches too?", lost = await turn("u-p7", text, [meals(chicken(TUE), `${WED} meal-4 | Eggs | 2 eggs`)]); expect(lost.said).not.toContain(text); expect(lost.said).toContain("I left out Meal 4 on Wed, Mar 10: I could not read its foods in grams.");
    const other = await turn("u-p8", text, [meals(chicken(TUE), chicken(WED)), { kind: "add_to_eats", name: "mystery" }]); expect(other.planned[0]).toHaveLength(2); expect(other.said).toContain(text);
  });
  it("loses only the meals that the food rules stop", async () => {
    const CHICKEN = "3f1b1a2c-0000-4000-8000-000000000011";
    mocks.evidence.mockResolvedValue({ status: "ready", preferenceFlags: ["no_pork"], byIdentity: new Proxy({}, { get: (_t, key) => fact({ foodName: String(key).includes(CHICKEN) ? "Pork bacon, cooked" : "Salmon, Atlantic" }) }) });
    const blocked = await turn("u-p4", READY, [meals(chicken(TUE), `${WED} meal-4 | Salmon | salmon 160`)]);
    expect(blocked.planned).toEqual([[`${WED} meal-4`]]); expect(blocked.said).toBe("I have the other meal ready. I left out Meal 4 on Tue, Mar 9: your food rules or Avoid list block chicken. Nothing is saved until you tap Confirm.");
  });
  it("says so when no meal can be checked, and when it cannot be done from that page", async () => {
    mocks.evidence.mockResolvedValue({ status: "unavailable", preferenceFlags: [], byIdentity: {} }); const down = await turn("u-p5", READY, [meals(chicken(TUE), chicken(WED))]);
    expect(down.planned).toEqual([]); expect(down.said).toContain("I left out Meal 4 on Tue, Mar 9; Meal 4 on Wed, Mar 10: I couldn't check chicken against your food rules."); expect(down.said).not.toContain(READY);
    const foods = await turn("u-p6", READY, [meals(chicken(TUE))], { kind: "page", page: "foods" }); expect(foods.planned).toEqual([]); expect(foods.said).not.toContain(READY); expect(foods.said).toContain("it cannot be done from the Foods page");
  });
});

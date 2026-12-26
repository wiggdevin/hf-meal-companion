/** "Plan other dinners for this week": what the server reads, what it leaves out, and what the answer says about it. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CoachActionCard from "@/components/CoachActionCard";
import Transcript from "@/components/coach/Transcript";
import { coachActionWireSchemaFor, groundActions, groundedCoachActionSchema, type CoachAction } from "@/lib/coach/actions";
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
  it("plans what it can read, and hands on what it left out", () => {
    expect(read(`${TUE} meal-4 | Chicken bowl | chicken 180; rice 200`, `${WED} meal-2 | Eggs | 2 eggs`, "tomorrow | Salad").data).toEqual({ ...plan(bowl), left: [{ place: "Meal 2 on Wed, Mar 10", why: "I could not read its foods in grams" }, { place: "one meal", why: "I could not read which day and which meal it is for" }] });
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
  it("does not offer Retry on a failed card that was made shorter, and keeps its actionId", () => {
    let state = start(week([TUE, WED, THU]), salmon("s1", TUE)); for (const type of ["action_confirm", "action_failed"] as const) state = nextChatState(state, { type, actionId: "w1", reason: "Connect and try again." } as never);
    const afterOne = done(state, "s1"), [e] = afterOne.actions;
    expect([e.action.actionId, e.status, e.noRetry, datesOf(e.action), e.reason]).toEqual(["w1", "failed", true, [WED, THU], `Connect and try again. Meal 4 on Tue, Mar 9: ${LEFT} Ask for the rest again.`]);
    expect(nextChatState(afterOne, { type: "action_retry", actionId: "w1" }).actions[0]).toEqual(e);
    const restored = nextChatState(initialChatState("t1"), { type: "restore", messages: afterOne.messages, actions: afterOne.actions });
    expect(nextChatState(restored, { type: "action_retry", actionId: "w1" }).actions[0]).toEqual(e);
    const [twice] = done(turn(afterOne, "m3", 6, salmon("s2", WED)), "s2").actions;
    expect([datesOf(twice.action), twice.noRetry, twice.reason]).toEqual([[THU], true, `Connect and try again. Meal 4 on Tue, Mar 9: ${LEFT} Meal 4 on Wed, Mar 10: ${LEFT} Ask for the rest again.`]);
    const html = (entry: object) => renderToStaticMarkup(createElement(CoachActionCard, { ...entry, canUndo: false, onRetry: () => {}, onUndo: () => {} } as never));
    expect(html(e)).not.toContain("Retry"); expect(html(state.actions[0])).toContain("Retry");
    const transcriptHtml = (s: typeof state) => renderToStaticMarkup(createElement(Transcript, { messages: s.messages, actions: s.actions, contentVersion: 0, onRetryAction: () => {} }));
    expect(transcriptHtml(afterOne)).not.toContain("Retry"); expect(transcriptHtml(state)).toContain("Retry");
    let series = start(salmon("w2", TUE, WED), salmon("s3", TUE)); for (const type of ["action_confirm", "action_failed"] as const) series = nextChatState(series, { type, actionId: "w2", reason: "Connect and try again." } as never);
    const [shortSeries] = done(series, "s3").actions;
    expect([shortSeries.action.actionId, shortSeries.noRetry, datesOf(shortSeries.action)]).toEqual(["w2", true, [WED]]);
    expect(html(shortSeries)).not.toContain("Retry");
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
      ports: { ...emptyCoachPorts, ...ports(), dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0 }) as unknown as { actions: CoachAction[]; messages: { role: string; content: string }[] };
    return { calls: generate.mock.calls.length, actions: out.actions, planned: out.actions.map(places), said: out.messages.findLast((m) => m.role === "assistant")!.content };
  };
  const READY = "2 dinners are ready. Tap Confirm to save them.", meals = (...lines: string[]) => ({ kind: "plan_meals", stringArgs: lines }), chicken = (date: string) => `${date} meal-4 | Chicken | chicken 150`;
  it("hands the week over in one answer, also when the model wrote one action for each day", async () => {
    expect(await turn("u-p1", READY, [meals(chicken(TUE), `${WED} meal-4 | Salmon | salmon 160`)])).toMatchObject({ calls: 1, planned: [[`${TUE} meal-4`, `${WED} meal-4`]], said: READY });
    const day = (from: string) => ({ kind: "set_slot_meal", from, slot: "meal-4", title: "Chicken", items: [{ name: "chicken", grams: 150 }] });
    expect(await turn("u-p2", READY, [day(TUE), day(WED), day(THU)])).toMatchObject({ calls: 1, planned: [[TUE, WED, THU].map((d) => `${d} meal-4`)], said: READY });
  });
  const dayMeal = (from: string, over: object = {}) => ({ kind: "set_slot_meal", from, slot: "meal-4", title: "Chicken", items: [{ name: "chicken", grams: 150 }], ...over });
  const expectsConfirm = (out: { actions: CoachAction[]; said: string }, count: number) => {
    expect(out.actions).toHaveLength(count);
    expect(out.actions.map(needsConfirmation)).toEqual(Array(count).fill(true));
    expect(out.actions.map((a) => needsConfirmation(groundedCoachActionSchema.parse(a)))).toEqual(Array(count).fill(true));
    expect(out.said).toContain("Nothing is saved until you tap Confirm.");
  };
  it("waits for Confirm on each day when weekdays stop joining", async () => {
    const out = await turn("u-u1", "Planned both dinners.", [dayMeal(TUE), dayMeal(WED, { weekdays: [3] })]);
    expectsConfirm(out, 2);
    expect(out.actions.map(proposalTitle)).toEqual(["Meal 4 on 1 day: Chicken", "Meal 4 on 1 day: Chicken"]);
    expect(out.actions.map((a) => proposalLines(a))).toEqual([["Tue, Mar 9", "It takes the place of what is planned there."], ["Wed, Mar 10", "It takes the place of what is planned there."]]);
  });
  it("waits for Confirm on each day when a date is more than 30 days ahead", async () => {
    expectsConfirm(await turn("u-u2", "Planned both dinners.", [dayMeal(TUE), dayMeal("2027-04-08")]), 2);
  });
  it("waits for Confirm on each part when two parts are for the same meal across days", async () => {
    expectsConfirm(await turn("u-u3", "Planned those dinners.", [dayMeal(TUE), dayMeal(WED), dayMeal(WED, { title: "Salmon" })]), 3);
  });
  it("waits for Confirm on each part when more than 21 meals stop joining", async () => {
    const twentyOne = Array.from({ length: 21 }, (_, i) => chicken(`2027-03-${String(i + 9).padStart(2, "0")}`));
    expectsConfirm(await turn("u-u4", "Planned all those dinners.", [meals(...twentyOne), dayMeal("2027-03-30")]), 2);
    expectsConfirm(await turn("u-u5", "Planned all those dinners.", [meals(...twentyOne), dayMeal("2027-03-30"), dayMeal("2027-03-31")]), 3);
  });
  it("still needs no Confirm for a change of one day only", async () => {
    for (const [i, list] of [
      [dayMeal(TUE)],
      [dayMeal(TUE), dayMeal(TUE, { slot: "meal-2" })],
      [dayMeal(WED, { weekdays: [3] })],
      [dayMeal("2027-04-08")],
    ].entries()) {
      const out = await turn(`u-one-${i}`, "Updated that day.", list);
      expect(out.actions.map(needsConfirmation)).toEqual(Array(list.length).fill(false));
      expect(out.said).toBe("Updated that day.");
    }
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

/** "I ate lunch": what the server reads, the order it hands to the phone, and what the turn says. */
import { describe, expect, it, vi } from "vitest";
import { actionSpecFor, claimsAction, coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { markEaten, markNotEaten, marksFirst } from "@/lib/coach/actions/mark-eaten";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { plannedMealOf } from "@/lib/server/planned-meal";
import { actionsInScope } from "@/lib/coach/scope";
import { groundPorts } from "./action-golden/ground-corpus";
import { heuristic } from "@/lib/coach/verify";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const DAY = "2027-03-08", NEXT = "2027-03-09", at = { training: { plan: undefined, today: DAY } };
const NO_RULES = { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" };
const ground = (kind: string, date: string, over: object = {}, more: object[] = []) => groundActions("u1", [{ kind, date, slot: "meal-2" }, ...more] as never, NO_RULES, groundPorts({ ...at, ...over } as never));

describe("on the server", () => {
  it("marks a meal of today or of an earlier day, never one that is still to come", async () => {
    for (const date of [DAY, "2027-03-01"]) expect(await ground("mark_eaten", date)).toMatchObject({ actions: [{ kind: "mark_eaten", date, slot: "meal-2", flagged: [] }], clarifications: [] });
    expect(await ground("mark_eaten", NEXT)).toMatchObject({ actions: [], clarifications: ["Tue, Mar 9 has not come yet, so I did not mark Meal 2."] });
    expect(await ground("mark_not_eaten", NEXT), "a mark that was made by mistake").toMatchObject({ actions: [{ kind: "mark_not_eaten", date: NEXT }], clarifications: [] });
  });
  it("reads the provider's shape for a meal slot and a real date only", () => {
    const read = (over: object) => coachActionWireSchemaFor(DAY).safeParse({ kind: "mark_eaten", date: DAY, slot: "meal-2", ...over });
    expect(read({}).data).toEqual({ kind: "mark_eaten", date: DAY, slot: "meal-2" });
    for (const bad of [{ slot: "snack" }, { slot: "lunch" }, { date: "yesterday" }, { slot: undefined }]) expect(read(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it("goes by the meal that Today showed, and refuses what the phone would refuse", async () => {
    const plate = { title: "Eggs with toast", kcal: 586, clear: true }, open = { eaten: false, logged: [] }, mark = (meal: object | null, kind = "mark_eaten") => ground(kind, DAY, { plannedMeal: async () => meal });
    expect((await mark({ ...open, plate })).actions).toEqual([{ kind: "mark_eaten", date: DAY, slot: "meal-2", actionId: "g1", flagged: [], was: { title: "Eggs with toast", kcal: 586 } }]);
    for (const meal of [null, open]) expect((await mark(meal)).actions[0], "the phone decides").not.toHaveProperty("was"); expect((await ground("mark_eaten", DAY, { plannedMeal: async () => { throw new Error("down"); } })).actions).toHaveLength(1);
    for (const [meal, why] of [[{ ...open, eaten: true }, "Meal 2 is marked as eaten already."], [{ ...open, none: true }, "I see no open meal for Meal 2 on Mon, Mar 8, so I did not mark it."], [{ ...open, plate: { ...plate, recipe: true } }, "Meal 2 is a recipe that you planned."], [{ ...open, plate: { ...plate, clear: false } }, "Meal 2 has a mark from your food rules."],
      [{ ...open, logged: ["Burger", "Fries"], plate }, "Your log has Burger and Fries for Meal 2 already."]] as const) expect(await mark(meal), why).toMatchObject({ actions: [], clarifications: [expect.stringContaining(why)] });
    expect(await mark({ ...open, plate }, "mark_not_eaten")).toMatchObject({ actions: [], clarifications: ["Meal 2 is not marked as eaten."] }); expect((await mark({ ...open, eaten: true, logged: ["Banana"] }, "mark_not_eaten")).actions).toHaveLength(1);
  });
  it("does not mark a meal that the same answer logs food for, or changes", async () => {
    const burger = (over: object = {}) => ({ kind: "log_meal", date: DAY, slot: "meal-2", title: "Chicken", items: [{ name: "chicken", grams: 150 }], ...over }), kinds = async (...more: object[]) => { const out = await ground("mark_eaten", DAY, {}, more); return [out.actions.map((a) => a.kind), out.clarifications]; };
    expect(await kinds(burger())).toEqual([["log_meal"], ["This answer has food for Meal 2 too, so I did not mark the planned meal as eaten. If you ate both, mark it on Today."]]);
    for (const other of [{ kind: "restore_slot", date: DAY, slot: "meal-2" }, { kind: "skip_slot", date: DAY, slot: "meal-2" }, { ...burger(), kind: "set_slot_meal", date: undefined, from: "2027-03-07", through: DAY }, { ...burger(), kind: "set_slot_meal", date: undefined, from: DAY }, { ...burger(), kind: "set_slot_meal", date: undefined, from: "2027-03-01", through: "2027-03-20", weekdays: [1, 3] }, { kind: "mark_not_eaten", date: DAY, slot: "meal-2" }]) expect((await kinds(other))[1], JSON.stringify(other)).toContain("This answer changes Meal 2 too, so I did not mark it as eaten. Tell me again when it is right.");
    for (const other of [{ kind: "add_slot_item", date: DAY, slot: "meal-2", item: { name: "chicken", grams: 50 } }, { ...burger(), kind: "set_slot_meal", date: undefined, from: DAY, through: "2027-03-20", weekdays: [2] }, burger({ slot: "snack" }), burger({ date: "2027-03-07" }), { kind: "restore_slot", date: DAY, slot: "meal-1" }, { ...burger(), kind: "set_slot_meal", date: undefined, from: NEXT, through: NEXT }, { ...burger(), kind: "set_slot_meal", date: undefined, from: "2027-03-07" }, { kind: "mark_eaten", date: DAY, slot: "meal-2" }, { kind: "move_slot", date: DAY, slot: "meal-2", time: "14:00" }]) expect((await kinds(other))[0], JSON.stringify(other)).toContain("mark_eaten");
    expect((await ground("mark_not_eaten", DAY, {}, [burger()])).actions.map((a) => a.kind), "something else instead").toEqual(["mark_not_eaten", "log_meal"]);
  });
  it("reads the meal from the server's day and from what the phone showed", () => {
    const day = (state: string, entries: object[] = [], over: object = {}) => ({ date: DAY, slots: [{ slot: "meal-2", state, ...over }], entries }) as never, shown = (over: object = {}, date = DAY) => ({ date, slots: [{ slot: "meal-2", title: "Eggs", clear: true, macros: [586, 1, 2, 3], items: [], ...over }] }) as never;
    expect(plannedMealOf(day("eaten"), undefined, "meal-2")).toEqual({ eaten: true, logged: [] }); expect(plannedMealOf(day("eaten"), shown(), "meal-2"), "the phone took the mark off").toEqual({ eaten: false, logged: [], plate: { title: "Eggs", kcal: 586, clear: true } });
    expect(plannedMealOf(day("eaten"), shown({}, NEXT), "meal-2")).toEqual({ eaten: true, logged: [] }); expect(plannedMealOf(day("empty"), shown(), "meal-3"), "Today showed none").toEqual({ eaten: false, none: true, logged: [] }); expect(plannedMealOf(day("empty"), undefined, "meal-2"), "the server cannot see it").toEqual({ eaten: false, logged: [] }); expect(plannedMealOf(day("eaten"), shown({ slot: "meal-3" }), "meal-2")).toEqual({ eaten: true, logged: [] });
    expect(plannedMealOf(day("empty", [], { skipped: true }), undefined, "meal-2")).toEqual({ eaten: false, none: true, logged: [] });
    expect(plannedMealOf(day("pending", [{ slot: "meal-2", name: "Burger" }, { slot: "snack", name: "Tea" }]), shown({ recipe: true, clear: false }), "meal-2")).toEqual({ eaten: false, logged: ["Burger"], plate: { title: "Eggs", kcal: 586, clear: false, recipe: true } });
  });
  it("puts the marks first, so that the open meals are still the ones that they saw", () => {
    const kinds = (...list: string[]) => marksFirst(list.map((kind, i) => ({ kind, i }))).map((a) => `${a.kind} ${a.i}`);
    expect(kinds("log_meal", "mark_eaten", "log_water", "mark_not_eaten")).toEqual(["mark_eaten 1", "mark_not_eaten 3", "log_meal 0", "log_water 2"]); expect(kinds("log_meal")).toEqual(["log_meal 0"]);
  });
  it("takes several meals of a date in one action, and makes one of each", async () => {
    const read = (over: object) => coachActionWireSchemaFor(DAY).safeParse({ kind: "mark_eaten", date: DAY, slot: "meal-1", ...over }).data, all = read({ stringArgs: ["meal-2", "meal-3", "meal-2"] }) as { kind: string };
    expect(all).toEqual({ kind: "mark_eaten", date: DAY, slot: "meal-1", more: ["meal-2", "meal-3", "meal-2"] }); expect(read({ stringArgs: [""] })).toEqual({ kind: "mark_eaten", date: DAY, slot: "meal-1" }); for (const list of [["dinner"], ["3"], ["meal-9"]]) expect(read({ stringArgs: list }), list[0]).toBeUndefined();
    for (const list of [["12:30"], ["1:15 pm", "7 PM"], ["at 12:30", "12.30"], ["noon", " "], ["12:30:00"], ["now"]]) expect(read({ stringArgs: list }), list[0]).toEqual({ kind: "mark_eaten", date: DAY, slot: "meal-1" }); for (const list of [["12:30", "Meal 3"], ["12:30, meal-3"]]) expect(read({ stringArgs: list })).toMatchObject({ more: ["meal-3"] });
    const one = (slot: string, kind = "mark_eaten") => ({ kind, date: DAY, slot }), water = { kind: "log_water" }; expect(marksFirst([water, all, one("meal-3"), one("meal-3", "mark_not_eaten")])).toEqual([one("meal-1"), one("meal-2"), one("meal-3"), one("meal-3", "mark_not_eaten"), water]);
    expect((await groundActions("u1", [all] as never, NO_RULES, groundPorts(at as never))).actions).toEqual([{ ...one("meal-1"), actionId: "g1", flagged: [] }]);
  });
  it("says on the card and in the history which meal it was", () => {
    const a = { actionId: "a", flagged: [], date: DAY, slot: "meal-2" as const }, eaten = { ...a, kind: "mark_eaten" as const }, off = { ...a, kind: "mark_not_eaten" as const };
    expect([markEaten.card.title(eaten), markEaten.card.pending!(eaten), markEaten.history(eaten)]).toEqual(["Marked meal 2 on Mon, Mar 8 as eaten", "Marking meal 2 on Mon, Mar 8 as eaten", " meal-2 on 2027-03-08"]);
    expect([markNotEaten.card.title(off), markNotEaten.card.pending!(off)]).toEqual(["Marked meal 2 on Mon, Mar 8 as not eaten", "Marking meal 2 on Mon, Mar 8 as not eaten"]);
    expect([actionSpecFor("mark_eaten"), actionSpecFor("mark_not_eaten")]).toEqual([markEaten, markNotEaten]); expect(markEaten.replay!.safeParse(eaten).success).toBe(true); expect(markEaten.replay!.safeParse({ ...eaten, slot: "snack" }).success).toBe(false);
  });
  it("belongs to the main coach, to Today and to the meal pages, and tells the model how", () => {
    expect([undefined, "today", "body"].map((page) => actionsInScope([{ kind: "mark_eaten" as const }, { kind: "mark_not_eaten" as const }], (page && { kind: "page", page }) as never).length)).toEqual([2, 2, 0]);
    expect(buildSystemPrompt({ today: DAY, constraints: NO_RULES })).toMatch(/mark_eaten \{ date, slot, stringArgs \}[\s\S]*mark_not_eaten \{ date, slot, stringArgs \}[\s\S]*Marked Meal 2 as eaten/);
  });
  it("marks from a meal card only the meal of that card", () => {
    const card = { kind: "component" as const, slotId: "meal-1", date: DAY } as never, mark = (over: object) => ({ kind: "mark_eaten" as const, date: DAY, slot: "meal-1", ...over });
    expect(actionsInScope([mark({}), mark({ more: ["meal-1"] })], card)).toHaveLength(2); expect(actionsInScope([mark({ more: ["meal-2"] }), mark({ more: ["meal-1", "meal-2"] }), mark({ slot: "meal-2" })], card)).toEqual([]);
    expect(actionsInScope([mark({ more: ["meal-2"] })], { kind: "page", page: "today" } as never)).toHaveLength(1);
  });
  it("counts words as a claim when they say that a meal was marked", () => {
    for (const said of ["Marked Meal 2 as eaten.", "I've marked your lunch as eaten.", "I marked the slot."]) expect(claimsAction(said), said).toBe(true);
    for (const said of ["Meal 2 is marked as eaten already.", "Your lunch has a mark.", "Marked improvement this week."]) expect(claimsAction(said), said).toBe(false);
  });
});

describe("in a turn", () => {
  const turn = async (text: string, actions: object[], user: string, over: object = {}) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    try {
      const out = await runFakeTurn(makeFakeDb({}).client, user, { threadId: null, messageId: crypto.randomUUID(), text: "I ate lunch", now: `${DAY}T18:00:00.000Z`, tz: "UTC", ...over } as never,
        { generate: vi.fn().mockResolvedValue({ kind: "final", text, actions }) as never, ports: { ...emptyCoachPorts, dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0,
          verifyReply: (async ({ reply, actions: kept }: { reply: string; actions: never[] }) => ({ flagged: heuristic(reply, kept), p: null })) as never }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
      return { actions: out.actions, answer: out.messages.findLast((x) => x.role === "assistant")!.content };
    } finally { vi.unstubAllEnvs(); }
  };
  const said = "Marked Meal 2 as eaten.", mark = (date: string) => ({ kind: "mark_eaten", date, slot: "meal-2" });
  it("hands the mark to the phone ahead of the rest, and keeps the words of the answer", async () => {
    const out = await turn(said, [{ kind: "log_water", ml: 250 }, mark(DAY)], "u-e1"); expect(out.actions).toMatchObject([mark(DAY), { kind: "log_water" }]); expect(out.answer).toBe(said);
  });
  it("goes by the meal that the phone sent, and says why it marked none", async () => {
    const shownDay = (over: object = {}) => ({ shownDay: { date: DAY, slots: [{ slot: "meal-2", title: "Eggs with toast", clear: true, macros: [586, 40, 50, 20], items: [], ...over }] } });
    const out = await turn(said, [mark(DAY)], "u-e5", shownDay()); expect(out.actions).toMatchObject([{ ...mark(DAY), was: { title: "Eggs with toast", kcal: 586 } }]); expect(out.answer).toBe(said);
    const slots = ["meal-1", "meal-2", "meal-3", "meal-4"], four = { shownDay: { date: DAY, slots: slots.map((slot) => ({ slot, title: slot, clear: true, macros: [500, 1, 2, 3], items: [] })) } }, every = "Marked all four meals as eaten.";
    const whole = await turn(every, [{ ...mark(DAY), slot: "meal-1", more: slots.slice(1) }], "u-e7", four); expect(whole.actions).toMatchObject(slots.map((slot) => ({ kind: "mark_eaten", slot, was: { title: slot } }))); expect(whole.answer).toBe(every);
    const none = await turn(said, [mark(DAY)], "u-e8", { shownDay: { date: DAY, slots: [] } }); expect(none.actions).toEqual([]); expect(none.answer).toContain("I see no open meal for Meal 2"); expect(none.answer).not.toContain("Marked Meal 2");
    const recipe = await turn(said, [mark(DAY)], "u-e6", shownDay({ recipe: true })); expect(recipe.actions).toEqual([]); expect(recipe.answer).toContain("is a recipe that you planned"); expect(recipe.answer).not.toContain("Marked Meal 2");
  });
  it("leaves the other meals alone when they ask from the card of one meal", async () => {
    const scope = { kind: "component", slotId: "meal-2", date: DAY }, both = "Marked Meal 2 and Meal 3 as eaten.";
    for (const [i, kind] of ["mark_eaten", "mark_not_eaten"].entries()) for (const [j, [slot, other]] of [["meal-2", "meal-3"], ["meal-3", "meal-2"]].entries()) {
      const out = await turn(both, [{ ...mark(DAY), kind, slot, more: [other] }], `u-s${i}${j}`, { scope }); expect(out.actions).toMatchObject([{ kind, slot: "meal-2" }]); expect(out.actions).toHaveLength(1);
      expect(out.answer).not.toContain("Meal 3"); expect(out.answer).toContain("I did not change anything else: from this meal card I can only change this meal on this day. Ask in the main coach for the rest.");
    }
    const none = await turn("Marked Meal 3 as eaten.", [{ ...mark(DAY), slot: "meal-3" }], "u-s4", { scope }); expect(none.actions).toEqual([]); expect(none.answer).toContain("I did not change anything: from this meal card"); expect(none.answer).not.toContain("Marked Meal 3");
  });
  it("never says that it is marked when it is not", async () => {
    expect((await turn(said, [], "u-e2")).answer).not.toContain("Marked"); const late = await turn(said, [mark(NEXT)], "u-e3"); expect(late.actions).toEqual([]); expect(late.answer).toContain("has not come yet"); expect(late.answer).not.toContain("Marked Meal 2");
    const sure = await turn("Meal 2 is done. Anything else?", [mark(NEXT)], "u-e4"); expect(sure.answer).toContain("has not come yet"); expect(sure.answer).not.toContain("is done");
  });
});

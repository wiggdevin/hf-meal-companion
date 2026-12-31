// @vitest-environment jsdom
/** "Add a note to my lunch: too salty": where the note goes, what the card says, and what Undo gives back. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { claimsAction, coachActionWireSchemaFor, groundActions, type CoachAction, type CoachActionInput } from "@/lib/coach/actions";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { undoNote } from "@/lib/coach/apply-note";
import { bindAccount } from "@/lib/device/account";
import { saveExtraNote } from "@/lib/log-note-client";
import { saveSlotNote } from "@/lib/plan-day-client";
import { EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { __resetStoreCache, getDay, loadStore, saveStore, updateDay } from "@/lib/store";
import { allOps } from "@/lib/sync/idb";
import type { LoggedFood } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { F } from "@/tests/helpers/meal-foods";
import { makeReadyStore } from "@/tests/today/_fixtures";
import { STAMP } from "./fixtures/rules-stamp";

const mocks = vi.hoisted(() => ({ eligible: vi.fn(), recipes: vi.fn() }));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: mocks.eligible }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: mocks.recipes }));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/coach/undo-client", async (o) => ({ ...(await o<object>()), startRecording: vi.fn() }));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", DATE = "2026-12-14", LUNCH = "meal-2" as const, [ONE, TWO] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const FOODS = [F.eggs, F.yogurt, F.oats, F.toast, F.tuna, F.banana, F.rice, F.broccoli, F.oliveOil], WHERE = "You find it in Note when you edit that meal on Today.";

describe("which meal, and what it says", () => {
  const wire = (fields: object, today = DATE) => coachActionWireSchemaFor(today).safeParse({ kind: "note_meal", ...fields });
  const ground = async (fields: object) => { const { actions, clarifications } = await groundActions("u1", [wire(fields).data as CoachActionInput], EMPTY_PROFILE,
    { newActionId: () => "a1", searchFoods: async () => [], knownEntries: async () => new Map([[ONE, "Chicken salad at 12:30"]]) }); return { actions, said: clarifications }; };
  it("takes an entry by its id and a planned meal by its date, and asks when one of them is not clear", async () => {
    expect((await ground({ entryId: ONE, stringArgs: ["add", " too salty "] })).actions).toMatchObject([{ how: "add", note: "too salty", at: { entryId: ONE }, what: "Chicken salad at 12:30" }]);
    expect((await ground({ date: `Mon ${DATE}`, slot: LUNCH, stringArgs: ["replace", "less salt"] })).actions).toMatchObject([{ at: { date: DATE, slot: LUNCH }, what: "Meal 2 on Mon, Dec 14" }]);
    expect((await ground({ slot: LUNCH, stringArgs: ["Remove", "too salty"] })).actions).toEqual([{ kind: "note_meal", how: "remove", at: { date: DATE, slot: LUNCH }, what: "Meal 2 on Mon, Dec 14", actionId: "a1", flagged: [] }]);
    expect(await ground({ stringArgs: ["add", "too salty"] })).toEqual({ actions: [], said: ["Which meal is the note for? I changed nothing yet."] });
    expect(await ground({ slot: LUNCH, stringArgs: ["add"] })).toEqual({ actions: [], said: ["What should the note on Meal 2 on Mon, Dec 14 say?"] });
    expect(await ground({ entryId: TWO, stringArgs: ["add", "too salty"] })).toEqual({ actions: [], said: ["I could not find that entry \u2014 which one do you mean?"] });
    expect([wire({ slot: LUNCH, stringArgs: ["too salty"] }).success, wire({ slot: "snack", stringArgs: ["add", "x"] }).success]).toEqual([false, false]);
  });
  it("catches a note that was not written, and no other talk of notes", () => {
    for (const said of ["Added a note to Meal 2.", "I put a note on your lunch.", "I\u2019ve left a short note on yesterday\u2019s dinner."]) expect(claimsAction(said), said).toBe(true);
    for (const said of ["I made a note of that.", "Noted.", "Your lunch has a note: too salty.", "You can put a note on your lunch."]) expect(claimsAction(said), said).toBe(false);
  });
});

describe("on the phone", () => {
  let h: ReturnType<typeof bindAccount>;
  const action = (how: string, note?: string, at: object = { date: DATE, slot: LUNCH }) => ({ actionId: crypto.randomUUID(), kind: "note_meal", how, ...(note ? { note } : {}), at, what: "Meal 2", flagged: [] }) as unknown as CoachAction;
  const run = (a: CoachAction) => applyCoachAction(a, { owner: A, rules: STAMP, tz: "UTC" });
  const done = async (a: CoachAction) => { const out = await run(a); if (out.status !== "applied") throw new Error(JSON.stringify(out)); return { ...out, undo: () => undoCoachAction(a.actionId, out.token ?? null, { owner: A }) }; };
  const planned = () => getDay(DATE)?.notes?.[LUNCH], logged = (id = ONE) => getDay(DATE)?.extras?.find((e) => e.id === id)?.note;
  const entry = (id: string, name: string, over: Partial<LoggedFood> = {}): LoggedFood => ({ id, name, at: `${DATE}T12:30:00.000Z`, slot: LUNCH, kcal: 400, protein: 30, carbs: 40, fat: 10, ...over }) as LoggedFood;
  beforeEach(async () => {
    localStorage.clear(); __resetStoreCache(); resetApplyState(); globalThis.indexedDB = new IDBFactory(); h = await resetTestAccount(A); saveStore(makeReadyStore(FOODS));
    mocks.eligible.mockReset().mockResolvedValue(new Set(FOODS.map((f) => f.id))); mocks.recipes.mockReset().mockResolvedValue([]);
  });
  it("writes the note of a planned meal, adds to it, and Undo gives back the one before", async () => {
    const first = await done(action("add", "too salty")); expect([planned(), first.notices]).toEqual(["too salty", ["The note says: \u201ctoo salty\u201d", WHERE]]);
    expect((await allOps(h)).at(-1)).toMatchObject({ entity: "plan_days", entity_id: DATE, payload: { slot_notes: { [LUNCH]: "too salty" } } });
    const more = await done(action("add", "half was enough")); expect(planned()).toBe("too salty\nhalf was enough"); await more.undo(); expect(planned()).toBe("too salty");
    const other = await done(action("replace", "fine")); expect([planned(), other.notices]).toEqual(["fine", ["The note says: \u201cfine\u201d", "Before: \u201ctoo salty\u201d", WHERE]]); await other.undo();
    const gone = await done(action("remove")); expect([planned(), gone.notices]).toEqual([undefined, ["It said: \u201ctoo salty\u201d"]]); await gone.undo(); expect(planned()).toBe("too salty");
    await first.undo(); expect(planned()).toBeUndefined();
  });
  it("writes the note of a logged meal, and of the log that a planned meal gave way to", async () => {
    updateDay(DATE, { extras: [entry(ONE, "Chicken salad", { note: "with Anna" })] }); const at = { entryId: ONE };
    const out = await done(action("add", "too salty", at)); expect([logged(), out.notices]).toEqual(["with Anna\ntoo salty", ["The note says: \u201cwith Anna\ntoo salty\u201d"]]); await out.undo(); expect(logged()).toBe("with Anna");
    updateDay(DATE, { itemOverrides: { [LUNCH]: { baseMealId: null, title: EATEN_LOGGED_NAME, components: [] } } }); await done(action("replace", "too salty")); expect([logged(), planned()]).toEqual(["too salty", undefined]);
    updateDay(DATE, { extras: [entry(ONE, "Chicken salad"), entry(TWO, "Apple")] });
    expect(await run(action("add", "too salty"))).toEqual({ status: "failed", reason: "Your log has Chicken salad and Apple for Meal 2. Tell me which one the note is for." });
  });
  it("writes nothing twice, and nothing where there is no meal", async () => {
    await saveSlotNote(DATE, LUNCH, "too salty\ncold"); const before = (await allOps(h)).length;
    expect((await done(action("add", "cold"))).notices).toEqual(["The note says that already: \u201ctoo salty\ncold\u201d"]);
    expect((await done(action("remove", undefined, { date: DATE, slot: "meal-1" }))).notices).toEqual(["There was no note."]);
    expect(await run(action("add", "x", { date: DATE, slot: "meal-6" }))).toEqual({ status: "failed", reason: "That day has no Meal 6, so I wrote no note." });
    expect(await run(action("add", "x", { entryId: TWO }))).toEqual({ status: "failed", reason: "That entry is not on this phone." });
    expect(await run(action("add", "x".repeat(1995)))).toEqual({ status: "failed", reason: "The note is too long with that, so nothing changed. Tell me what to leave out." });
    mocks.eligible.mockRejectedValue(new Error("offline")); expect(await run(action("add", "x"))).toEqual({ status: "failed", reason: "I could not read your plan just now, so I left Meal 2 as it is. Try again." });
    expect([(await allOps(h)).length, getDay(DATE)?.notes]).toEqual([before, { [LUNCH]: "too salty\ncold" }]);
  });
  it("leaves a note alone that they changed since", async () => {
    const out = await done(action("add", "too salty")); await saveSlotNote(DATE, LUNCH, "my own words");
    const token = out.token as Parameters<typeof undoNote>[0]; await expect(undoNote(token, h)).rejects.toThrow("The note changed since, so Undo left it alone."); expect(planned()).toBe("my own words");
    await saveSlotNote(DATE, LUNCH, ""); expect(await undoNote(token, h)).toEqual({ already: true });
    updateDay(DATE, { extras: [entry(ONE, "Chicken salad")] });
    await expect(saveExtraNote(DATE, ONE, "x", { guard: (now) => { if (now === undefined) throw new Error("changed"); } })).rejects.toThrow("changed"); expect(logged()).toBeUndefined();
    expect(Object.keys(loadStore().days)).toEqual([DATE]);
  });
});

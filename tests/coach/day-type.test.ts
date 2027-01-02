// @vitest-environment jsdom
/** "Make today a rest day": what the server reads, what the phone saves, and what Undo gives back. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { claimsAction, coachActionWireSchemaFor, groundActions, type CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { undoDayType } from "@/lib/coach/apply-day-type";
import { bindAccount } from "@/lib/device/account";
import { savePlanDay } from "@/lib/plan-day-client";
import { resolveDay } from "@/lib/resolve";
import { allOps } from "@/lib/sync/idb";
import { __resetStoreCache, loadStore, saveStore } from "@/lib/store";
import type { Macros } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { F } from "@/tests/helpers/meal-foods";
import { makeReadyStore } from "@/tests/today/_fixtures";
import { groundPorts } from "./action-golden/ground-corpus";
import { STAMP } from "./fixtures/rules-stamp";

vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
const trap = vi.hoisted(() => ({ full: "" }));
vi.mock("@/lib/plan-day-client", async (o) => {
  const real = await o<typeof import("@/lib/plan-day-client")>();
  return { ...real, savePlanDay: (...a: Parameters<typeof real.savePlanDay>) => (a[0] === trap.full ? Promise.reject(new Error("The phone's storage is full.")) : real.savePlanDay(...a)) };
});
vi.mock("@/lib/coach/undo-client", async (o) => ({ ...(await o<object>()), startRecording: vi.fn() }));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", TODAY = "2026-12-14", REST = "2026-12-13", KIND = "set_day_type";
const NO_RULES = { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" };
const wire = (date: string | undefined, ...stringArgs: string[]) => coachActionWireSchemaFor(TODAY).safeParse({ kind: KIND, date, stringArgs });
const plan = { days: [{ date: "2026-12-16", workout: "Upper Body" }, { date: "2026-12-11", workout: "Legs" }], workouts: [] };
const ground = async (date: string | undefined, dayAs: string, through?: string, ...more: object[]) => { const { actions, clarifications } = await groundActions("u1", [...more, { ...wire(date, dayAs).data as object, ...(through ? { through } : {}) }] as never, NO_RULES, { ...groundPorts(), training: { plan, today: TODAY } } as never); return { actions, said: clarifications }; };

describe("what the server reads", () => {
  it("a date and what it is, and the workout that stays on it", async () => {
    expect(await ground(TODAY, "Rest")).toEqual({ said: [], actions: [{ kind: KIND, dates: [TODAY], dayAs: "rest", actionId: expect.any(String), flagged: [] }] });
    expect((await ground("Wed 2026-12-16", "rest")).actions).toMatchObject([{ dates: ["2026-12-16"], workouts: [{ date: "2026-12-16", name: "Upper Body" }] }]);
    for (const [date, dayAs] of [["2026-12-16", "training"], ["2026-12-11", "rest"], ["2026-12-16", "schedule"]]) expect((await ground(date, dayAs)).actions[0], `${date} ${dayAs}`).not.toHaveProperty("workouts");
    expect((await ground("2026-12-14", "rest", "2026-12-17")).actions).toMatchObject([{ dates: ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"], workouts: [{ name: "Upper Body" }] }]);
    const moved = await ground("2026-12-16", "rest", undefined, { kind: "move_workout", moves: [{ from: "2026-12-16", to: "2026-12-17" }] }); expect(moved.actions.at(-1)).not.toHaveProperty("workouts");
    const weekly = await ground("2026-12-16", "rest", undefined, { kind: "move_workout", everyWeek: true, moves: [{ from: "2026-12-09", to: "2026-12-10" }] }); expect(weekly.actions.at(-1)).not.toHaveProperty("workouts");
  });
  it("no other word, and no day that is far away", async () => {
    expect([wire(TODAY, "easy").success, wire(TODAY).success]).toEqual([false, false]);
    for (const [date, through] of [[undefined], ["2026-11-31"], ["2027-01-00"], ["2026-12-16", "2026-12-14"]]) expect(await ground(date, "rest", through), `${date}`).toEqual({ actions: [], said: ["Which day do you mean? I left your days as they are."] });
    expect((await ground(TODAY, "rest", "2026-12-28")).said).toEqual(["I can set 14 days at once, so nothing changed. Which ones come first?"]);
    for (const date of ["2026-11-29", "2027-02-13"]) expect(await ground(date, "rest")).toEqual({ actions: [], said: [expect.stringContaining("is too far away for me to change, so nothing changed.")] });
  });
  it("a claim needs the action", () => {
    for (const text of ["Set today as a rest day.", "I've made Saturday a rest day.", "Marked it as a training day.", "Switched Sunday to a rest day!", "Set Friday and Saturday as rest days.", "Got it. Set today as a rest day.", "Set Thu, Mar 11 as your training day.", "I\u2019ve put Friday back on your schedule.", "Made this week rest days.", "Set today through Friday as rest days.", "Set Monday\u2013Friday as rest days.", "Set the next 5 days as rest days.", "Set the rest of the week as rest days.",
      "Set every day this week as a rest day.", "Set the 18th as a rest day.", "Set Friday the 18th as a rest day.", "Set tomorrow (Tuesday) as a rest day.", "Set today and the next two days as rest days.", "I have set your Friday as a rest day.", "Set today to rest."]) expect(claimsAction(text), text).toBe(true);
    for (const text of ["Set aside a rest day this week.", "I made you a week with a rest day on Sunday.", "Should I say I set Sunday as a rest day?", "Today is a rest day.", "I made it lighter because today is a rest day.", "I changed nothing: today is a rest day already.", "If I set Friday as a rest day, your target drops.", "I\u2019ve made a plan: 3 workouts and a rest day on Sunday.",
      "Open Today and tap the day type. Set it to a rest day there.", "Your log shows no workout on Sunday. Set it as a rest day if you did not train.", "I made it a rest day dinner: lighter on carbs, same protein.", "When I set Friday as a rest day, your target drops to 1,800 kcal.",
      "Once I set Friday as a rest day, your food follows.", "I set Thursday as a training day earlier, as you asked.", "For a week off, set them as rest days in advance."]) expect(claimsAction(text), text).toBe(false);
  });
});

const action = (dayAs: string, date: string | string[] = TODAY, workout?: string) => ({ actionId: crypto.randomUUID(), kind: KIND, dates: [date].flat(), dayAs, flagged: [], ...(workout ? { workouts: [{ date: [date].flat().at(-1), name: workout }] } : {}) }) as unknown as CoachAction;
const run = (a: CoachAction) => applyCoachAction(a, { owner: A, rules: STAMP, tz: "UTC", now: new Date(`${TODAY}T09:00:00Z`) });
const done = async (a: CoachAction) => { const out = await run(a); if (out.status !== "applied") throw new Error(JSON.stringify(out)); return out; };
const takeBack = (a: CoachAction, out: Awaited<ReturnType<typeof done>>) => undoCoachAction(a.actionId, out.token ?? null, { owner: A });
const held = (date = TODAY) => loadStore().days[date]?.dayTypeOverride, kcal = (date = TODAY) => resolveDay(loadStore(), date).targets?.kcal;
let h: ReturnType<typeof bindAccount>;
/** They train on Mondays. */
const food = (training: Macros, rest: Macros = { kcal: 1800, protein: 120, carbs: 190, fat: 60 }) => {
  const store = makeReadyStore([F.eggs, F.oats, F.tuna, F.rice, F.banana, F.oliveOil], undefined, rest), { settings } = store;
  saveStore({ ...store, settings: { ...settings, trainingWeekdays: [1], activeTargetProfile: { ...settings.activeTargetProfile!, training } } });
};
beforeEach(async () => {
  trap.full = "";
  localStorage.clear(); __resetStoreCache(); resetApplyState(); h = await resetTestAccount(A); globalThis.indexedDB = new IDBFactory();
  food({ kcal: 2200, protein: 130, carbs: 260, fat: 71 });
});

describe("the day on the phone", () => {
  it("cannot write a shared Routine day without the owner's tap", async () => {
    const a = { ...action("rest"), reviewWithRoutine: true as const };
    await expect(run(a)).resolves.toMatchObject({ status: "failed", askConfirm: true });
    expect(held()).toBeUndefined();
    expect(kcal()).toBe(2200);
    await expect(applyCoachAction(a, { owner: A, rules: STAMP, tz: "UTC", confirmed: true }))
      .resolves.toMatchObject({ status: "applied" });
    expect(held()).toBe("rest");
  });

  it("gets the food of a rest day, goes to the account, and Undo gives the training day back", async () => {
    const a = action("rest", TODAY, "Upper Body"), out = await done(a); expect([resolveDay(loadStore(), TODAY).dayType, kcal()]).toEqual(["rest", 1800]);
    expect(out).toMatchObject({ token: { kind: KIND, days: [{ date: TODAY, previous: null, written: "rest" }] }, notices: ["Your food for that day: 1,800 kcal and 120 g protein. It was 2,200 kcal.",
      "Upper Body is still on your training plan for that day. Ask me to move it, if you do not want it there."] });
    expect((await allOps(h)).at(-1)).toMatchObject({ entity: "plan_days", entity_id: TODAY, payload: { day_type_override: "rest" } });
    await takeBack(a, out); expect([held(), kcal()]).toEqual([undefined, 2200]); expect((await allOps(h)).at(-1)).toMatchObject({ payload: { day_type_override: null } });
  });
  it("goes back on the schedule, and Undo keeps the choice that was there", async () => {
    await savePlanDay(REST, { dayTypeOverride: "training-10" }); const a = action("schedule", REST), out = await done(a);
    expect(held(REST)).toBeUndefined(); expect(out.notices![0]).toBe("On your schedule it is a rest day.");
    await takeBack(a, out); expect(held(REST)).toBe("training-10");
  });
  it("writes nothing for a day that is like that already", async () => {
    expect(await done(action("rest", REST))).toEqual({ status: "applied", notices: ["Sun, Dec 13 is a rest day already. Nothing changed."] });
    expect((await done(action("schedule"))).notices).toEqual(["Mon, Dec 14 follows your schedule already: it is a training day."]); expect(await allOps(h)).toEqual([]);
  });
  it("Undo leaves a day alone that was set since", async () => {
    const a = action("rest"), out = await done(a); await savePlanDay(TODAY, { dayTypeOverride: "training-10" });
    const token = out.token as Parameters<typeof undoDayType>[0]; await expect(undoDayType(token, h)).rejects.toThrow("Mon, Dec 14 changed since, so Undo left it alone."); expect(held()).toBe("training-10");
    await savePlanDay(TODAY, { dayTypeOverride: null }); expect(await undoDayType(token, h)).toEqual({ already: true });
  });
  it("sets several days, says which were so already, and Undo gives back each one that nobody changed", async () => {
    const days = ["2026-12-13", "2026-12-14", "2026-12-15"]; await savePlanDay("2026-12-15", { dayTypeOverride: "training-10" }); const out = await done(action("rest", days, "Legs"));
    expect(days.map((d) => held(d))).toEqual([undefined, "rest", "rest"]);
    expect(out.notices).toEqual(["Sun, Dec 13 was like that already.", "Your food on a rest day: 1,800 kcal and 120 g protein. On a training day it is 2,200 kcal.", "Legs (Tue, Dec 15) is still on your training plan. Ask me to move it, if you do not want it there."]);
    await savePlanDay(TODAY, { dayTypeOverride: "training-10" }); const token = out.token as Parameters<typeof undoDayType>[0];
    expect(await undoDayType(token, h)).toEqual({ note: "Mon, Dec 14 changed since, so Undo left it alone." }); expect(days.map((d) => held(d))).toEqual([undefined, "training-10", "training-10"]);
    expect((await done(action("rest", ["2026-12-19", "2026-12-20"]))).notices).toEqual(["These days are rest days already. Nothing changed."]);
  });
  it("Undo goes on after a day that did not save, names it, and a second Undo ends it", async () => {
    const days = ["2026-12-14", "2026-12-21", "2026-12-28"], out = await done(action("rest", days)), token = out.token as Parameters<typeof undoDayType>[0]; expect(days.map((d) => held(d))).toEqual(["rest", "rest", "rest"]);
    trap.full = days[1]; await savePlanDay(days[0], { dayTypeOverride: "training-10" });
    await expect(undoDayType(token, h)).rejects.toThrow("Mon, Dec 21 did not go back. Try Undo again. Mon, Dec 14 changed since, so Undo left it alone."); expect(days.map((d) => held(d))).toEqual(["training-10", "rest", undefined]);
    trap.full = ""; expect(await undoDayType(token, h)).toEqual({ note: "Mon, Dec 14 changed since, so Undo left it alone. Mon, Dec 28 was back already." }); expect(held(days[1])).toBeUndefined();
  });
  it("counts the days that were so already when there are many", async () => {
    const days = Array.from({ length: 7 }, (_, i) => `2026-12-${14 + i}`); expect((await done(action("rest", days))).notices![0]).toBe("6 of the days were like that already.");
  });
  it("tells other carbs and fat when the calories are the same", async () => {
    food({ kcal: 1800, protein: 120, carbs: 210, fat: 50 }); expect((await done(action("rest"))).notices).toEqual(["Your food for that day: still 1,800 kcal and 120 g protein, with 190 g carbs and 60 g fat."]);
  });
  it("says when the food is the same on both days, or has no targets yet", async () => {
    food({ kcal: 1800, protein: 120, carbs: 190, fat: 60 }); expect((await done(action("rest"))).notices).toEqual(["Your food targets stay 1,800 kcal: they are the same on rest and training days."]);
    const store = loadStore(); saveStore({ ...store, settings: { ...store.settings, activeTargetProfile: undefined } as never }); expect((await done(action("training"))).notices).toEqual([]);
  });
});

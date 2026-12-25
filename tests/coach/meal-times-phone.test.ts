// @vitest-environment jsdom
/** "I always eat lunch at 1": the coach changes the usual time that Settings keeps, for every day, and Undo gives the old one back. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeReceipt } from "@/lib/coach/action-receipt";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, MAYBE_DONE_REASON, OTHER_ACCOUNT_REASON, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { undoMealTimes } from "@/lib/coach/apply-meal-times";
import { bindAccount } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { saveItemOverride } from "@/lib/plan-day-client";
import { resolveDay } from "@/lib/resolve";
import { startAccountSync } from "@/lib/sync/account-sync";
import { allOps } from "@/lib/sync/idb";
import { __resetStoreCache, loadStore, saveStore } from "@/lib/store";
import type { Settings } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { F } from "@/tests/helpers/meal-foods";
import { makeReadyStore } from "@/tests/today/_fixtures";
import { STAMP } from "./fixtures/rules-stamp";

vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/coach/undo-client", async (o) => ({ ...(await o<object>()), startRecording: vi.fn() }));

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"], DATE = "2026-12-13", NOW = new Date(`${DATE}T09:00:00Z`);
const USUAL = ["08:00", "11:30", "15:00", "18:30"];
type Times = [slot: string, time: string | null][];
let h: ReturnType<typeof bindAccount>, stop = () => {};
const action = (...times: Times) => ({ actionId: crypto.randomUUID(), kind: "set_meal_times", times: times.map(([slot, time]) => ({ slot, time })), flagged: [] }) as unknown as CoachAction;
const run = (a: CoachAction, owner = A) => applyCoachAction(a, { owner, rules: STAMP, tz: "UTC", now: NOW });
const takeBack = (a: CoachAction, done: Awaited<ReturnType<typeof run>>) => undoCoachAction(a.actionId, done.status === "applied" ? done.token ?? null : null, { owner: A });
const settings = (over: Partial<Settings>) => saveStore({ ...loadStore(), settings: { ...loadStore().settings, ...over } });
/** What Today and every other day show. */
const shown = (date = DATE) => resolveDay(loadStore(), date).slots.map((s) => s.time);
const refused = (reason: string) => ({ status: "failed", reason: expect.stringContaining(reason) });
beforeEach(async () => {
  localStorage.clear(); __resetStoreCache(); resetApplyState(); h = await resetTestAccount(A); globalThis.indexedDB = new IDBFactory();
  saveStore(makeReadyStore([F.eggs, F.oats, F.tuna, F.rice, F.banana, F.oliveOil])); settings({ mealsPerDay: 4, slotTimes: {}, shiftMinutes: 0 });
});
afterEach(() => { stop(); stop = () => {}; delete window.jadasNative; });

describe("the usual time of a meal", () => {
  it("changes for every day, goes to the account as an edit in Settings does, and Undo gives the old one back", async () => {
    stop = startAccountSync(h, { run: async () => {}, flushUndos: async () => {}, rollTargetDay: () => false });
    expect(shown()).toEqual(USUAL);
    const a = action(["meal-2", "13:00"]), done = await run(a);
    expect(done).toEqual({ status: "applied", token: { kind: "set_meal_times", slots: [{ slot: "meal-2", previous: null, written: "13:00" }] } });
    for (const date of [DATE, "2026-12-14", "2027-03-01"]) expect(shown(date), date).toEqual(["08:00", "13:00", "15:00", "18:30"]);
    await vi.waitFor(async () => expect((await allOps(h)).at(-1)).toMatchObject({ entity: "user_settings", payload: { slot_times: { "meal-2": "13:00" }, shift_minutes: 0 } }));
    await takeBack(a, done); expect(shown()).toEqual(USUAL); expect(loadStore().settings.slotTimes).toEqual({});
    await vi.waitFor(async () => expect((await allOps(h)).at(-1)).toMatchObject({ payload: { slot_times: {} } }));
  });
  it("takes several at once, and one can go back to the app's own time", async () => {
    settings({ slotTimes: { "meal-1": "06:45", "meal-3": "16:00" } });
    const a = action(["meal-1", null], ["meal-2", "12:15"], ["meal-4", "19:00"]), done = await run(a);
    expect(shown()).toEqual(["08:00", "12:15", "16:00", "19:00"]);
    await takeBack(a, done); expect(loadStore().settings.slotTimes).toEqual({ "meal-1": "06:45", "meal-3": "16:00" });
  });
  it("is the time that they said, also when Settings moves the whole day", async () => {
    settings({ shiftMinutes: 45 });
    const a = action(["meal-2", "13:00"]), done = await run(a);
    expect(shown()).toEqual(["08:45", "13:00", "15:45", "19:15"]); expect(loadStore().settings).toMatchObject({ shiftMinutes: 45, slotTimes: { "meal-2": "12:15" } });
    await takeBack(a, done); expect(shown()[1]).toBe("12:15");
    expect(await run(action(["meal-3", "16:00"], ["meal-1", "00:20"]))).toEqual(refused("Settings moves your whole day by 45 minutes, so Meal 1 cannot be at 00:20."));
    expect(shown()).toEqual(["08:45", "12:15", "15:45", "19:15"]);
    settings({ shiftMinutes: -30 }); expect(await run(action(["meal-4", "23:45"]))).toEqual(refused("Meal 4 cannot be at 23:45"));
    expect((await run(action(["meal-1", "00:00"]))).status).toBe("applied"); expect(shown()[0]).toBe("00:00");
  });
  it("changes nothing for a meal that the day does not have", async () => {
    settings({ mealsPerDay: 3 });
    expect(await run(action(["meal-1", "09:00"], ["meal-4", "20:00"]))).toEqual(refused("You have 3 meals a day, so there is no Meal 4. Nothing changed."));
    expect(loadStore().settings.slotTimes).toEqual({});
  });
  it("says when it was set that way already, and offers no Undo for it", async () => {
    settings({ slotTimes: { "meal-2": "13:00" } });
    expect(await run(action(["meal-2", "13:00"], ["meal-1", null]))).toEqual({ status: "applied", notices: ["It was set that way already."] });
  });
});

describe("what the card says with it", () => {
  const notices = async (...times: Times) => { const done = await run(action(...times)); return done.status === "applied" ? done.notices ?? [] : done.reason; };
  it("names a day that keeps a time of its own", async () => {
    const { components } = resolveDay(loadStore(), DATE).slots[1];
    for (const [date, time] of [[DATE, "14:00"], ["2026-12-14", "15:00"]]) await saveItemOverride(date, "meal-2", { baseMealId: null, components, followPlan: true, time });
    expect(await notices(["meal-2", "13:00"])).toEqual(["Today Meal 2 stays at 14:00, the time that it got for this day."]);
    expect(shown()[1]).toBe("14:00"); expect(shown("2026-12-15")[1]).toBe("13:00");
    expect(await notices(["meal-2", "14:00"]), "the same time as today's own").toEqual([]);
  });
  it("names two meals that are out of order now, and only when it moved one of them", async () => {
    expect(await notices(["meal-2", "15:00"])).toEqual(["Meal 3 is at 15:00, and Meal 2 at 15:00. Tell me if one of them should move."]);
    expect(await notices(["meal-3", "07:30"])).toEqual(["Meal 3 is at 07:30, and Meal 2 at 15:00. Tell me if one of them should move."]);
    expect(await notices(["meal-1", "06:00"])).toEqual([]);
  });
  it("tells an iPhone with reminders that they follow later", async () => {
    window.jadasNative = { setMealReminders: vi.fn() } as never;
    expect(await notices(["meal-2", "13:00"])).toEqual(["If you use meal reminders on this iPhone, they take the new times when you open Settings."]);
  });
});

describe("Undo and accounts", () => {
  it("leaves a time alone that changed since, and gives the others back", async () => {
    const a = action(["meal-2", "13:00"], ["meal-3", "16:00"]), done = await run(a);
    settings({ slotTimes: { ...loadStore().settings.slotTimes, "meal-3": "16:30" } });
    await expect(takeBack(a, done)).rejects.toThrow("Meal 3 got another time since, so Undo left that alone."); expect(shown()).toEqual(["08:00", "11:30", "16:30", "18:30"]);
  });
  it("is one time only, so a card that was used does not take a later change back", async () => {
    const a = action(["meal-2", "13:00"]); await run(a); settings({ slotTimes: { "meal-2": "12:00" } });
    expect(await run(a)).toMatchObject({ status: "applied" }); expect(shown()[1]).toBe("12:00");
  });
  it("does not run again when the page closed while it was saved", async () => {
    const lost = action(["meal-2", "13:00"]); writeReceipt(h, lost, "pending");
    expect(await run(lost)).toEqual({ status: "failed", reason: MAYBE_DONE_REASON }); expect(loadStore().settings.slotTimes).toEqual({});
  });
  it("tells an open page of each change, with the new times in the store already", async () => {
    const seen: unknown[] = [], look = () => { seen[seen.length] = loadStore().settings.slotTimes["meal-2"] ?? null; }; window.addEventListener(SYNCED_EVENT, look);
    try { const a = action(["meal-2", "13:00"]), done = await run(a); expect(seen).toEqual(["13:00"]); await takeBack(a, done); expect(seen).toEqual(["13:00", null]); }
    finally { window.removeEventListener(SYNCED_EVENT, look); }
  });
  it("is quiet about a time that the person already set back", async () => {
    const a = action(["meal-2", "13:00"], ["meal-3", "16:00"]), done = await run(a); settings({ slotTimes: { "meal-3": "16:00" } });
    await takeBack(a, done); expect(shown()).toEqual(USUAL);
  });
  it("writes to no other account", async () => {
    const a = action(["meal-2", "13:00"]), done = await run(a), old = h;
    await resetTestAccount(B); saveStore(makeReadyStore([F.eggs])); settings({ slotTimes: { "meal-2": "12:00" } });
    expect(await run(action(["meal-2", "14:00"]))).toMatchObject({ status: "failed", reason: OTHER_ACCOUNT_REASON });
    await expect(takeBack(a, done)).rejects.toThrow(OTHER_ACCOUNT_REASON);
    await expect(undoMealTimes({ kind: "set_meal_times", slots: [{ slot: "meal-2", previous: null, written: "12:00" }] }, old)).rejects.toThrow();
    expect(loadStore().settings.slotTimes).toEqual({ "meal-2": "12:00" });
  });
});

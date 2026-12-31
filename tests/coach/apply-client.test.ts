import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import type { FoodComponent, ResolvedDay, Store, StoredDay } from "@/lib/types";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";
import { deferred, stubLocalStorage } from "./_w4c1_helpers";

const mocks = vi.hoisted(() => ({
  addExtra: vi.fn(), allOps: vi.fn(), commitLogEntry: vi.fn(), getRow: vi.fn(),
  loadStore: vi.fn(), removeExtra: vi.fn(), enqueue: vi.fn(), resolveDay: vi.fn(), saveMealEdit: vi.fn(),
}));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/foods/eligible-client", async (o) => ({ ...(await o<object>()), ...(await import("./fixtures/rules-stamp")).allVerified }));
vi.mock("@/lib/foods/rule-marks", async (o) => (await import("./fixtures/rules-stamp")).everyLineClear(o as never));
vi.mock("@/lib/store", () => ({
  addExtra: mocks.addExtra, getFoods: () => ({}), loadStore: mocks.loadStore, removeExtra: mocks.removeExtra,
}));
vi.mock("@/lib/foods/uuid5", () => ({ uuidV5: async (_ns: string, name: string) => (name.includes(":item:") ? ITEM_ID : ENTRY_ID) }));
vi.mock("@/lib/resolve", () => ({ resolveDay: mocks.resolveDay }));
vi.mock("@/lib/recipes/accepted-client", async () => (await import("./fixtures/rules-stamp")).noPlannedRecipe);
vi.mock("@/lib/plan-day-client", () => ({ saveMealEdit: mocks.saveMealEdit }));
vi.mock("@/lib/log-commit-client", async (o) => ({
  ...(await o<typeof import("@/lib/log-commit-client")>()), commitLogEntry: mocks.commitLogEntry,
}));
vi.mock("@/lib/sync/outbox", () => ({ enqueue: mocks.enqueue, USER_SETTINGS_KEY: "settings", mutateUserSettings: vi.fn() }));
vi.mock("@/lib/sync/idb", () => ({
  allOps: mocks.allOps, getRow: mocks.getRow, closeAllAccountDbs: vi.fn(), getMeta: async () => undefined,
}));

import {
  ACTION_TIMEOUT_MS, ACTION_TIMEOUT_REASON, UNDO_TIMEOUT_REASON,
  ACTION_PENDING_REASON, UNDO_PENDING_REASON, applyCoachAction, undoCoachAction,
} from "@/lib/coach/apply-client";
import { USED_BEFORE } from "@/lib/coach/apply-shared";
import { applySetSlotMeal } from "@/lib/coach/apply-slot";
import { resetPlanDayQueue } from "@/lib/sync/plan-day-queue";
import { buffered, resetTimings } from "@/lib/timing";

vi.stubGlobal("navigator", { onLine: false });

const DATE = "2026-09-16";
const ENTRY_ID = "11111111-1111-4111-8111-111111111111";
const ITEM_ID = "22222222-2222-4222-8222-222222222222";
const FOOD_REF = "33333333-3333-4333-8333-333333333333";
const FOR_ACCT = expect.objectContaining({ account: expect.objectContaining({ userId: TEST_USER }) });
const CTX = { owner: TEST_USER, rules: STAMP, tz: "UTC", now: new Date("2026-09-16T08:00:00Z") };
const OK = (extra: Record<string, unknown> = {}) => ({
  status: "ok", entry_id: ENTRY_ID, rev: 1, items: [], totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 }, ...extra,
});
const chicken: FoodComponent = {
  name: "Chicken breast", qty: 100, unit: "g", role: "protein", macros: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 },
};
const rice: FoodComponent = {
  name: "White rice", qty: 100, unit: "g", role: "carb", macros: { kcal: 130, protein: 2.7, carbs: 28, fat: 0.3 },
};
const g = (over: Partial<GroundedActionItem> = {}): GroundedActionItem => ({
  name: "Chicken breast", grams: 150, foodRefId: FOOD_REF, catalogFoodRevisionId: 77,
  kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6, verdict: "allowed", ...over,
});
const gNamed = (name: string) => { const { grams: _g, ...rest } = g({ name }); return rest; };
const logAct = (actionId: string, over: Record<string, unknown> = {}) =>
  ({ actionId, kind: "log_meal", date: DATE, slot: "meal-1", items: [g()], flagged: [], ...over }) as CoachAction;
const seriesAct = (actionId: string, dates = [DATE, "2026-09-17", "2026-09-18"]) => ({
  actionId, kind: "set_slot_meal", from: DATE, dates, slot: "meal-1", title: "Chicken and rice", items: [g()], flagged: [],
}) as CoachAction;
const slotBase = { date: DATE, slot: "meal-1" as const, baseMealId: "breakfast", planned: [chicken, rice] };
/** The person tapped Confirm. */
const TAPPED = { confirmed: true };
const apply = (a: CoachAction, extra: Record<string, unknown> = {}) => applyCoachAction(a, { ...CTX, ...extra });
const keyFor = (id: string) => `smc:u:${h.userId}:coach-action:${id}`;
const day = (components: FoodComponent[] = [chicken, rice]): ResolvedDay => ({
  date: DATE, dayType: "training-7-fasted", isFloorDay: false, targets: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  extras: [], consumed: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, waterCups: 0,
  slots: [{ slot: "meal-1", time: "08:00", label: "Meal 1", components, macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
    eaten: false, meal: { id: "breakfast", name: "Breakfast", slot: "meal-1", components,
      macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, prepMinutes: 0, tags: [] } }],
});
function savesInto(days: Store["days"]): (...args: unknown[]) => Promise<StoredDay> {
  mocks.loadStore.mockReturnValue({ settings: {}, days } as unknown as Store);
  let writes = 0;
  return async (...args) => {
    const [d, slot, baseMealId, edit] = args as [string, "meal-1", string, { components: FoodComponent[] | null; title?: string }];
    const ov = { baseMealId, components: edit.components ?? [], title: edit.title, mutationId: `w-${writes += 1}` };
    days[d] = { date: d, itemOverrides: { [slot]: ov } } as unknown as StoredDay;
    return days[d];
  };
}
const lastEdit = () => mocks.saveMealEdit.mock.calls[0][3];

let storage: Map<string, string>;
let h: AccountHandle;
beforeEach(async () => {
  vi.clearAllMocks();
  h = await resetTestAccount();
  resetPlanDayQueue();
  storage = stubLocalStorage();
  mocks.loadStore.mockReturnValue({ settings: {}, days: { [DATE]: { date: DATE } } } as unknown as Store);
  mocks.resolveDay.mockReturnValue(day());
  mocks.saveMealEdit.mockResolvedValue({ date: DATE });
  mocks.commitLogEntry.mockResolvedValue(OK());
  mocks.enqueue.mockResolvedValue(undefined);
  mocks.allOps.mockResolvedValue([]);
  mocks.getRow.mockResolvedValue(undefined);
  resetTimings();
});
afterEach(() => { vi.useRealTimers(); resetTimings(); });

describe("applyCoachAction", () => {
  it("logs one grounded meal at the slot time and mirrors it into Today", async () => {
    const res = await apply(logAct("a-log", { note: "  Felt fine  " }),
      { tz: "America/Los_Angeles", now: new Date("2026-09-16T17:00:00.000Z") });
    expect(mocks.commitLogEntry).toHaveBeenCalledWith({
      entry_id: ENTRY_ID, title: "Chicken breast", eaten_at: "2026-09-16T15:00:00.000Z",
      tz: "America/Los_Angeles", local_date: DATE, slot: "meal-1", method: "text", note: "Felt fine",
      items: [{ id: ITEM_ID, seq: 1, food_ref_id: FOOD_REF, qty: 150, unit: "g", grams: 150,
        portion_id: null, food_revision_id: 77, was_edited: false }],
    }, { fetchImpl: undefined, account: h });
    expect(mocks.addExtra).toHaveBeenCalledWith(DATE, expect.objectContaining({
      id: ENTRY_ID, name: "Chicken breast", slot: "meal-1", grams: 150, note: "Felt fine",
    }));
    expect(res).toMatchObject({ status: "applied", token: { kind: "log_meal", entryId: ENTRY_ID } });
  });

  it("uses the supplied dish title and passes null catalog revisions through", async () => {
    await apply(logAct("a-titled", { slot: "snack", title: "Spaghetti bolognese" }), { now: new Date("2026-09-16T12:00:00.000Z") });
    expect(mocks.commitLogEntry.mock.calls[0][0]).toMatchObject({ title: "Spaghetti bolognese", slot: "snack" });
    expect(mocks.addExtra).toHaveBeenCalledWith(DATE, expect.objectContaining({ name: "Spaghetti bolognese", slot: "snack" }));
    await apply(logAct("a-null-rev", { items: [g({ catalogFoodRevisionId: null })] }));
    expect(mocks.commitLogEntry.mock.calls[1][0].items[0].food_revision_id).toBeNull();
  });

  it.each([["snack", "09:14"], ["meal-6", "09:14"], ["meal-1", "08:00"]])("keeps the time of the message for a log that was tapped the next day: %s", async (slot, time) => {
    await apply(logAct(`a-asked-${slot}`, { slot, title: "Oats", askedAt: "09:14", confirm: true }), { ...TAPPED, now: new Date("2026-09-17T07:00:00.000Z") });
    expect(mocks.commitLogEntry.mock.calls[0][0]).toMatchObject({ eaten_at: `${DATE}T${time}:00.000Z`, local_date: DATE });
  });

  it("treats an offline queued log as applied and tombstones it on undo", async () => {
    const queued: unknown[] = [];
    mocks.enqueue.mockImplementation(async (_h: unknown, op: unknown) => { queued.push(op); });
    mocks.allOps.mockImplementation(async () => queued);
    mocks.commitLogEntry.mockImplementationOnce(async (req) => {
      await mocks.enqueue(h, {
        op_id: "44444444-4444-4444-8444-444444444444", entity: "log_entries", entity_id: req.entry_id,
        kind: "create", base_rev: null, payload: { ...req, id: req.entry_id }, client_ts: "2026-09-16T12:00:00.000Z",
      });
      return { status: "queued" };
    });
    const res = await apply(logAct("a-log"));
    expect(res).toMatchObject({ status: "applied", token: { baseRev: null } });
    expect(mocks.addExtra).toHaveBeenCalledOnce();
    if (res.status !== "applied") throw new Error("expected an applied result");
    await undoCoachAction("a-log", res.token);
    expect(queued).toEqual([
      expect.objectContaining({ entity_id: ENTRY_ID, kind: "create", base_rev: null }),
      expect.objectContaining({ entity_id: ENTRY_ID, kind: "delete", base_rev: 1 }),
    ]);
    expect(mocks.removeExtra).toHaveBeenCalledWith(DATE, ENTRY_ID);
  });

  it("applies the same actionId only once", async () => {
    const a = logAct("a-idempotent");
    const first = await apply(a);
    expect(await apply(a)).toEqual({ ...first, notices: [USED_BEFORE] });
    expect(mocks.commitLogEntry).toHaveBeenCalledOnce();
    expect(mocks.addExtra).toHaveBeenCalledOnce();
  });

  it("keeps a timed-out write guarded and records its late success", async () => {
    vi.useFakeTimers();
    const commit = deferred<Awaited<ReturnType<typeof mocks.commitLogEntry>>>();
    mocks.commitLogEntry.mockReturnValueOnce(commit.promise);
    const [a, settled] = [logAct("a-late"), vi.fn()];
    const pending = apply(a, { onSettled: settled });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS);
    await expect(pending).resolves.toEqual({ status: "failed", reason: ACTION_TIMEOUT_REASON });
    await expect(apply(a)).resolves.toEqual({ status: "failed", reason: ACTION_PENDING_REASON });
    commit.resolve(OK());
    await vi.waitFor(() => expect(settled).toHaveBeenCalledWith(expect.objectContaining({ status: "applied" })));
    expect(JSON.parse(localStorage.getItem(keyFor("a-late")) ?? "null")).toMatchObject({ status: "applied" });
    expect(mocks.commitLogEntry).toHaveBeenCalledOnce();
  });

  it.each<[string, GroundedActionItem, RegExp]>([
    ["incomplete nutrition (audit #20)", g({ name: "Mystery bar", proteinPer100g: null, fatPer100g: null }),
      /Mystery bar has incomplete nutrition/],
    ...([-50, 0, Number.NaN, Number.POSITIVE_INFINITY, 2001].map((grams): [string, GroundedActionItem, RegExp] =>
      [`${grams} g (Grok r6)`, g({ name: "Banana", grams }), /Banana needs an amount/])),
  ])("refuses to log %s before committing", async (_label, item, pattern) => {
    const res = await apply(logAct(`a-bad-${_label}`, { items: [item] }), { now: new Date("2026-09-16T12:00:00.000Z") });
    expect(res).toMatchObject({ status: "failed", reason: expect.stringMatching(pattern) });
    expect(mocks.commitLogEntry).not.toHaveBeenCalled();
    expect(mocks.addExtra).not.toHaveBeenCalled();
  });

  it("drops recall on failed apply and retains only the newest 50 records", async () => {
    mocks.commitLogEntry.mockResolvedValueOnce({ status: "invalid", issues: [] });
    await apply(logAct("a-failed"));
    expect(localStorage.getItem(keyFor("a-failed"))).toBeNull();
    for (let i = 0; i < 51; i += 1) {
      await apply({ actionId: `a-capped-${i}`, kind: "move_slot", date: DATE, slot: "meal-1", time: "19:30", flagged: [] });
    }
    expect(localStorage.getItem(keyFor("a-capped-0"))).toBeNull();
    expect(localStorage.getItem(keyFor("a-capped-1"))).not.toBeNull();
    expect(localStorage.getItem(keyFor("a-capped-50"))).not.toBeNull();
    expect([...storage.keys()].filter((k) => k.startsWith(keyFor("a-capped-")) && !k.endsWith(":receipt"))).toHaveLength(50);
  });

  it("adds one grounded component without resizing existing lines", async () => {
    const res = await apply({
      actionId: "a-add", kind: "add_slot_item", date: DATE, slot: "meal-1", flagged: [],
      item: g({ name: "Avocado", grams: 50, kcalPer100g: 160, proteinPer100g: 2, carbsPer100g: 8.5, fatPer100g: 14.7 }),
    });
    expect(mocks.saveMealEdit).toHaveBeenCalledWith(
      DATE, "meal-1", "breakfast", expect.objectContaining({ planned: [chicken, rice] }), FOR_ACCT);
    expect(lastEdit().components).toEqual([
      chicken, rice, { name: "Avocado", qty: 50, unit: "g", role: "free", macros: { kcal: 80, protein: 1, carbs: 4.3, fat: 7.4 } },
    ]);
    expect([lastEdit().components[0], lastEdit().components[1], res.status]).toEqual([chicken, rice, "applied"]);
    expect(lastEdit().components[0]).toBe(chicken);
    expect(lastEdit().components[1]).toBe(rice);
  });

  it("removes substring match, prefers exact match, and fails on ambiguous or missing names", async () => {
    const rm = (name: string, id = name) => apply({ actionId: `a-rm-${id}`, kind: "remove_slot_item",
      date: DATE, slot: "meal-1", ...gNamed(name), flagged: [] });
    expect((await rm("RICE")).status).toBe("applied");
    expect(lastEdit().components[0]).toBe(chicken);
    const [egg, eggplant, eggs] = [{ ...chicken, name: "Egg" }, { ...rice, name: "Eggplant" }, { ...chicken, name: "Eggs" }];
    mocks.resolveDay.mockReturnValue(day([eggplant, egg, eggs]));
    expect((await rm("egg")).status).toBe("applied");
    expect(mocks.saveMealEdit.mock.calls[1][3].components).toEqual([eggplant, eggs]);
    mocks.saveMealEdit.mockClear();
    mocks.resolveDay.mockReturnValue(day([eggplant, eggs]));
    expect(await rm("egg", "egg-amb")).toEqual({ status: "failed", reason: expect.stringMatching(/more than one/i) });
    mocks.resolveDay.mockReturnValue(day());
    expect(await rm("salmon")).toEqual({ status: "failed", reason: expect.stringContaining("salmon") });
    expect(mocks.saveMealEdit).not.toHaveBeenCalled();
  });

  it("sets one matching line without resizing its neighbor, and moves a slot cleanly", async () => {
    const res = await apply({
      ...g({ name: "chicken" }), actionId: "a-set", kind: "set_slot_item",
      date: DATE, slot: "meal-1", name: "chicken", grams: 150, flagged: [],
    });
    const comps = lastEdit().components as FoodComponent[];
    expect(comps).toEqual([
      { name: "Chicken breast", qty: 150, unit: "g", role: "protein", macros: { kcal: 248, protein: 46.5, carbs: 0, fat: 5.4 } }, rice,
    ]);
    expect(comps[1]).toBe(rice);
    expect(res.status).toBe("applied");
    expect((await apply({ actionId: "a-move", kind: "move_slot", date: DATE, slot: "meal-1", time: "19:30", flagged: [] })).status)
      .toBe("applied");
    expect(mocks.saveMealEdit).toHaveBeenLastCalledWith(DATE, "meal-1", "breakfast", { planned: [chicken, rice], time: "19:30" }, FOR_ACCT);
  });

  it("materializes a meal series once per action id and rolls back on failure", async () => {
    const dates = [DATE, "2026-09-17", "2026-09-18"];
    const a = seriesAct("a-series", dates);
    const first = await apply(a, TAPPED);
    expect(mocks.saveMealEdit.mock.calls.map((c) => c[0])).toEqual(dates);
    for (const c of mocks.saveMealEdit.mock.calls) {
      expect(c[3]).toMatchObject({ title: "Chicken and rice", components: [expect.objectContaining({ name: "Chicken breast" })] });
    }
    expect(first).toMatchObject({ status: "applied", token: { kind: "set_slot_meal", dates: dates.map((d) => ({ date: d })) } });
    expect(await apply(a, TAPPED)).toEqual({ ...first, notices: [USED_BEFORE] });
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(3);
    expect(mocks.removeExtra).not.toHaveBeenCalled();

    mocks.saveMealEdit.mockClear();
    const save = savesInto({});
    mocks.saveMealEdit.mockImplementationOnce(save).mockImplementationOnce(save).mockRejectedValueOnce(new Error("Disk unavailable"));
    expect(await apply(seriesAct("a-series-fails"), TAPPED)).toEqual({ status: "failed", reason: "Disk unavailable" });
    const item = [expect.objectContaining({ name: "Chicken breast" })];
    expect(mocks.saveMealEdit.mock.calls.map((c) => [c[0], c[3].components, c[3].title])).toEqual([
      [DATE, item, "Chicken and rice"], ["2026-09-17", item, "Chicken and rice"], ["2026-09-18", item, "Chicken and rice"],
      ["2026-09-17", null, null], [DATE, null, null],
    ]);
  });

  it("keeps the original apply error when rollback also fails and names unrestored dates", async () => {
    const [applyErr, restoreErr] = [new Error("Disk unavailable"), new Error("Restore unavailable")];
    mocks.saveMealEdit.mockImplementationOnce(savesInto({})).mockRejectedValueOnce(applyErr).mockRejectedValueOnce(restoreErr);
    let caught: unknown;
    try {
      await applySetSlotMeal(seriesAct("a-df", [DATE, "2026-09-17"]) as Extract<CoachAction, { kind: "set_slot_meal" }>, { ...CTX });
    } catch (e) { caught = e; }
    expect(caught).toBe(applyErr);
    expect(caught).toMatchObject({ message: expect.stringContaining(DATE), cause: restoreErr });
  });

  it("settles a stalled apply as failed at the action timeout", async () => {
    vi.useFakeTimers();
    mocks.saveMealEdit.mockReturnValueOnce(new Promise(() => {}));
    const pending = apply({ actionId: "a-timeout", kind: "move_slot", date: DATE, slot: "meal-1", time: "19:30", flagged: [] },
      { fastPath: true });
    await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS);
    await expect(pending).resolves.toEqual({ status: "failed", reason: ACTION_TIMEOUT_REASON });
    expect(buffered()).toEqual([expect.objectContaining({ path: "coach-action", step: "action-failed" })]);
  });
});

describe("undoCoachAction", () => {
  it("undoes a materialized meal series with one composite token", async () => {
    const prev = { baseMealId: "breakfast", components: [rice], title: "Rice bowl" };
    mocks.loadStore.mockReturnValue({ settings: {}, days: {
      [DATE]: { date: DATE, itemOverrides: { "meal-1": prev } }, "2026-09-17": { date: "2026-09-17" },
    } } as unknown as Store);
    const applied = await apply(seriesAct("a-series-undo", [DATE, "2026-09-17"]), TAPPED);
    if (applied.status !== "applied") throw new Error("expected applied series");
    const written = (applied.token as { dates: { date: string; applied?: FoodComponent[] }[] }).dates;
    mocks.loadStore.mockReturnValue({ settings: {}, days: Object.fromEntries(written.map((r) => [r.date, {
      date: r.date, itemOverrides: { "meal-1": { baseMealId: "breakfast", components: r.applied, title: "Chicken and rice" } },
    }])) } as unknown as Store);
    mocks.saveMealEdit.mockClear();
    await undoCoachAction("a-series-undo", applied.token, { now: CTX.now });
    expect(mocks.saveMealEdit).toHaveBeenNthCalledWith(1, "2026-09-17", "meal-1", "breakfast",
      { planned: [chicken, rice], components: null, title: null }, FOR_ACCT);
    expect(mocks.saveMealEdit).toHaveBeenNthCalledWith(2, DATE, "meal-1", "breakfast",
      { planned: [chicken, rice], components: [rice], title: "Rice bowl" }, FOR_ACCT);
  });

  it("removes the logged extra and queues a normalized log-entry tombstone", async () => {
    localStorage.setItem(keyFor("a-undo"), JSON.stringify({ status: "applied" }));
    await undoCoachAction("a-undo", { kind: "log_meal", date: DATE, entryId: ENTRY_ID, baseRev: 1 }, { fastPath: true });
    expect(mocks.removeExtra).toHaveBeenCalledWith(DATE, ENTRY_ID);
    expect(mocks.enqueue).toHaveBeenCalledWith(h, expect.objectContaining({
      entity: "log_entries", entity_id: ENTRY_ID, kind: "delete", base_rev: 1, payload: {},
    }));
    expect(localStorage.getItem(keyFor("a-undo"))).toBeNull();
    expect(buffered()).toEqual([expect.objectContaining({ path: "coach-action", step: "action-undone" })]);
  });

  it.each(["add_slot_item", "remove_slot_item", "set_slot_item"] as const)("restores previous override after %s", async (kind) => {
    await undoCoachAction(`a-${kind}`, { kind, ...slotBase, previous: { baseMealId: "breakfast", components: [rice] } });
    expect(mocks.saveMealEdit).toHaveBeenCalledWith(
      DATE, "meal-1", "breakfast", { planned: [chicken, rice], components: [rice] }, FOR_ACCT);
  });

  it("restores first-time component edit and move_slot overrides", async () => {
    await undoCoachAction("a-first", { kind: "add_slot_item", ...slotBase, previous: null });
    await undoCoachAction("a-m1", { kind: "move_slot", ...slotBase,
      previous: { baseMealId: "breakfast", components: [chicken, rice], followPlan: true, time: "08:00" } });
    await undoCoachAction("a-m2", { kind: "move_slot", ...slotBase, previous: null });
    expect(mocks.saveMealEdit).toHaveBeenNthCalledWith(1, DATE, "meal-1", "breakfast",
      { planned: [chicken, rice], components: null }, FOR_ACCT);
    expect(mocks.saveMealEdit).toHaveBeenNthCalledWith(2, DATE, "meal-1", "breakfast",
      { planned: [chicken, rice], time: "08:00" }, FOR_ACCT);
    expect(mocks.saveMealEdit).toHaveBeenNthCalledWith(3, DATE, "meal-1", "breakfast",
      { planned: [chicken, rice], time: null }, FOR_ACCT);
  });

  it("rejects a stalled undo and guards it until the underlying write settles", async () => {
    vi.useFakeTimers();
    const save = deferred<unknown>();
    mocks.saveMealEdit.mockReturnValueOnce(save.promise);
    localStorage.setItem(keyFor("a-late-undo"), JSON.stringify({ status: "applied" }));
    const token = { kind: "move_slot" as const, ...slotBase, previous: null };
    const settled = vi.fn();
    const rejected = expect(undoCoachAction("a-late-undo", token, { onSettled: settled })).rejects.toThrow(UNDO_TIMEOUT_REASON);
    await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS);
    await rejected;
    await expect(undoCoachAction("a-late-undo", token)).rejects.toThrow(UNDO_PENDING_REASON);
    save.resolve({ date: DATE });
    await vi.waitFor(() => expect(settled).toHaveBeenCalledWith({ status: "undone" }));
    expect(localStorage.getItem(keyFor("a-late-undo"))).toBeNull();
    expect(mocks.saveMealEdit).toHaveBeenCalledOnce();
  });

  it("says what a late undo left alone also when it settles after the wait", async () => {
    vi.useFakeTimers();
    const save = deferred<unknown>(), settled = vi.fn();
    mocks.saveMealEdit.mockReturnValueOnce(save.promise);
    const token = { kind: "set_slot_meal" as const, dates: ["2026-09-15", DATE].map((date) => ({ ...slotBase, date, previous: null })) };
    const rejected = expect(undoCoachAction("a-late-note", token, { onSettled: settled, now: CTX.now })).rejects.toThrow(UNDO_TIMEOUT_REASON);
    await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS);
    await rejected;
    save.resolve({ date: DATE });
    await vi.waitFor(() => expect(settled).toHaveBeenCalledWith({ status: "undone",
      note: "1 of 2 meals are what they were before. The others are over, or you had them already." }));
    expect(mocks.saveMealEdit).toHaveBeenCalledOnce();
  });

  it("reports nutrition_unchecked once without persisting it, and on delete undo", async () => {
    mocks.commitLogEntry.mockResolvedValueOnce(OK({ nutrition_unchecked: true }));
    expect(await apply(logAct("a-unchecked"))).toMatchObject({ status: "applied", nutritionUnchecked: true });
    const stored = JSON.parse(localStorage.getItem(keyFor("a-unchecked")) ?? "{}");
    expect(stored.status).toBe("applied");
    expect(stored).not.toHaveProperty("nutritionUnchecked");
    const checked = await apply(logAct("a-checked"));
    expect(checked.status).toBe("applied");
    expect(checked).not.toHaveProperty("nutritionUnchecked");

    const delToken = {
      kind: "delete_entry" as const, date: DATE, slot: "meal-1" as const, eatenAt: "2026-09-16T15:00:00.000Z",
      entry: { id: ENTRY_ID, foodId: "meal", name: "Chicken", portionLabel: "1 item", qty: 1, grams: 150,
        macros: { kcal: 248, protein: 46, carbs: 0, fat: 5 }, at: "2026-09-16T15:00:00.000Z", tz: "UTC" },
      items: [{ foodRefId: FOOD_REF, grams: 150, name: "Chicken", revisionId: 77 }],
    };
    mocks.commitLogEntry.mockResolvedValueOnce(OK({ entry_id: "x", nutrition_unchecked: true }));
    expect(await undoCoachAction("a-del-unchecked", delToken)).toEqual({ nutritionUnchecked: true });
    expect(mocks.addExtra).toHaveBeenCalledWith(DATE, expect.objectContaining({ name: "Chicken" }));
    expect(await undoCoachAction("a-del-checked", delToken)).toBeUndefined();
  });
});

import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { __resetStoreCache, getDay, loadStore, updateDay } from "@/lib/store";
import { saveItemOverride } from "@/lib/plan-day-client";
import { resolveDay } from "@/lib/resolve";
import { accountDbName, allOps, allRows, appendOp, CATALOG_STORE, countOps, DB_VERSION, deleteOp, deleteRow,
  getCursor, getLastSyncAt, getMeta, getRow, openAccountDb, putRow, setCursor, setLastSyncAt } from "./idb";
import { serializePlanDay } from "./plan-day-queue";
import { restoreCachedPlanDays } from "./plan-cache";
import { ENTITIES, type SyncOp } from "./types";
import { DAY, freshAccount, TS } from "@/tests/helpers/coloc-sync-harness";

const [A, B] = ["a", "b"].map((c) => `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`);
const op = (op_id: string): SyncOp =>
  ({ op_id, entity: "water_log", entity_id: DAY, kind: "update", base_rev: 1, payload: { cups: 1 }, client_ts: TS });
describe("the account database and isolation", () => {
  beforeEach(async () => { await freshAccount(A); unbindAccount(); });
  it("opens smc-u-<userId> v1 with entity, outbox, meta, and catalog stores", async () => {
    const db = await openAccountDb(bindAccount(A));
    expect([db.name, db.version, DB_VERSION]).toEqual([accountDbName(A), 1, 1]);
    for (const s of [...ENTITIES, "outbox", "meta", CATALOG_STORE]) expect([...db.objectStoreNames]).toContain(s);
  });
  it("stores, lists, and deletes rows by entity_key", async () => {
    const h = bindAccount(A); await putRow(h, "water_log", DAY, { local_date: DAY, cups: 4, rev: 2 });
    expect(await getRow(h, "water_log", DAY)).toEqual({ local_date: DAY, cups: 4, rev: 2 });
    await putRow(h, "water_log", "2026-09-12", { local_date: "2026-09-12", cups: 1, rev: 1 });
    expect((await allRows(h, "water_log")).length).toBe(2);
    await deleteRow(h, "water_log", DAY); expect(await getRow(h, "water_log", DAY)).toBeUndefined();
  });
  it("appends outbox ops in order and deletes by op_id", async () => {
    const h = bindAccount(A);
    await appendOp(h, op("11111111-1111-4111-8111-111111111111"), 1_000);
    await appendOp(h, op("22222222-2222-4222-8222-222222222222"), 2_000);
    const ops = await allOps(h);
    expect([ops.map((o) => o.seq), await countOps(h)]).toEqual([[1, 2], 2]);
    expect(ops[0]).toMatchObject({ attempts: 0, next_attempt_at: 1_000, queued_at: new Date(1_000).toISOString() });
    await deleteOp(h, ops[0].op_id); expect((await allOps(h)).map((o) => o.seq)).toEqual([2]);
  });
  it("starts cursor at 0 and lastSyncAt at null and remembers updates", async () => {
    const h = bindAccount(A); expect([await getCursor(h), await getLastSyncAt(h)]).toEqual([0, null]);
    await setCursor(h, 42); await setLastSyncAt(h, TS); expect([await getCursor(h), await getLastSyncAt(h)]).toEqual([42, TS]);
  });
  it("carries stores for phase 3 and phase 6 entities", async () => {
    const db = await openAccountDb(bindAccount(A));
    const names = ["recipes", "favorites_foods", "favorites_recipes", "favorites_meals", "target_profiles", "target_proposals"];
    for (const s of names) expect(db.objectStoreNames.contains(s)).toBe(true);
  });
  it("keeps A's rows out of B's database", async () => {
    await putRow(bindAccount(A), "water_log", DAY, { local_date: DAY, cups: 4, user_id: A });
    expect(await getRow(bindAccount(B), "water_log", DAY)).toBeUndefined();
  });
  it("stamps user_id on every appended op", async () => {
    const h = bindAccount(A); await appendOp(h, op("o1")); expect((await allOps(h))[0]).toMatchObject({ op_id: "o1", user_id: A });
  });
  it("refuses a stale read", async () => {
    const a = bindAccount(A); bindAccount(B); await expect(getCursor(a)).rejects.toBeInstanceOf(AccountChanged);
  });
  it("refuses a stale write and writes nothing", async () => {
    const a = bindAccount(A); bindAccount(B);
    await expect(putRow(a, "water_log", "d", { cups: 1 })).rejects.toBeInstanceOf(AccountChanged);
    unbindAccount(); expect(await getRow(bindAccount(A), "water_log", "d")).toBeUndefined();
  });
  it("refuses a stale append and queues nothing", async () => {
    const a = bindAccount(A); await openAccountDb(a); bindAccount(B);
    await expect(appendOp(a, op("o1"))).rejects.toBeInstanceOf(AccountChanged);
    unbindAccount(); expect(await allOps(bindAccount(A))).toEqual([]);
  });
  it("does not save a cursor for a stale handle", async () => {
    const a = bindAccount(A); await setCursor(a, 5); bindAccount(B);
    await expect(setCursor(a, 9)).rejects.toBeInstanceOf(AccountChanged);
    unbindAccount(); expect(await getCursor(bindAccount(A))).toBe(5);
  });
  it("drops reads that were pending when the account changed", async () => {
    const a = bindAccount(A); await putRow(a, "water_log", "d", { local_date: "d", cups: 3, user_id: A });
    await openAccountDb(a); const pending = [getRow(a, "water_log", "d"), allRows(a, "water_log"), getMeta(a, "cursor")];
    bindAccount(B); for (const p of pending) await expect(p).rejects.toBeInstanceOf(AccountChanged);
  });
  it("does not cache a failed open", async () => {
    const h = bindAccount(A); const real = globalThis.indexedDB;
    globalThis.indexedDB = { open: () => { throw new Error("blocked"); } } as unknown as IDBFactory;
    await expect(openAccountDb(h)).rejects.toThrow("blocked");
    globalThis.indexedDB = real; await expect(openAccountDb(h)).resolves.toBeTruthy();
  });
});
describe("plan-cache recovery", () => {
  let h: AccountHandle;
  const [date, eatenAt] = ["2026-09-15", "2026-09-15T09:00:00Z"];
  const coffee = { baseMealId: "coffee-latte", components: [], followPlan: true, time: "10:00" };
  const row = { user_id: "a", local_date: date, rev: 3, item_overrides: { coffee }, slot_notes: {} };
  const put = (over: Record<string, unknown> = {}) => putRow(h, "plan_days", date, { ...row, ...over });
  beforeEach(async () => { h = await freshAccount("a"); __resetStoreCache(); });
  it("restores a consumed cached plan without replaying the cursor", async () => {
    await put(); await setCursor(h, 18); expect([getDay(date), await restoreCachedPlanDays(h)]).toEqual([undefined, 1]);
    expect(resolveDay(loadStore(), date).slots.find((s) => s.slot === "coffee")?.time).toBe("10:00");
    expect([await getCursor(h), await restoreCachedPlanDays(h)]).toEqual([18, 0]);
  });
  it("restores eaten ticks and preserves local logs, water and marks", async () => {
    await put({ eaten_slots: { coffee: { eaten_at: eatenAt, changed_at: eatenAt } } });
    updateDay(date, { waterMl: 480, eaten: { coffee: "done" }, extras: [], gut: "good" });
    const updatedAt = getDay(date)?.updatedAt; await restoreCachedPlanDays(h);
    expect(getDay(date)).toMatchObject({ waterMl: 480, extras: [], gut: "good", updatedAt, eaten: { coffee: eatenAt } });
  });
  it("never restores another account's or ownerless cached row", async () => {
    for (const user_id of ["b", undefined]) { await put({ user_id }); expect(await restoreCachedPlanDays(h)).toBe(0); }
    expect(getDay(date)).toBeUndefined();
  });
  it("does not overwrite a queued local edit even if the legacy store was lost", async () => {
    await put(); await saveItemOverride(date, "coffee", { ...coffee, time: "11:00" }); __resetStoreCache();
    expect([await restoreCachedPlanDays(h), getDay(date)]).toEqual([0, undefined]);
  });
  it("preserves existing normalized authority after the pending op is gone", async () => {
    await put(); await restoreCachedPlanDays(h); updateDay(date, { itemOverrides: { coffee: { ...coffee, time: "12:00" } } });
    expect([await restoreCachedPlanDays(h), getDay(date)?.itemOverrides?.coffee?.time]).toEqual([0, "12:00"]);
  });
  it("cancels queued recovery when the authenticated identity changes", async () => {
    await put(); let release!: () => void;
    const held = serializePlanDay(date, () => new Promise<void>((r) => { release = r; }));
    await Promise.resolve(); let current = true; const recovery = restoreCachedPlanDays(h, () => current);
    current = false; release(); await held; expect([await recovery, getDay(date)]).toEqual([0, undefined]);
  });
  it("serializes recovery with a concurrent local edit so the local intent wins", async () => {
    await put(); await Promise.all([restoreCachedPlanDays(h), saveItemOverride(date, "coffee", { ...coffee, time: "14:00" })]);
    expect(getDay(date)?.itemOverrides?.coffee?.time).toBe("14:00");
  });
  it("skips malformed plan data", async () => {
    await put({ item_overrides: { coffee: { ...coffee, time: "bad" } } });
    expect([await restoreCachedPlanDays(h), getDay(date)]).toEqual([0, undefined]);
  });
});

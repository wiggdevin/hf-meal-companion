// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { HELD_LINE, adoptLegacyDevice, legacyHeldCount } from "@/lib/device/legacy-adoption";
import { RECOVER_CONFIRM, installHeldChangesConsole, listHeldLegacyOps, recoverHeldLegacyOps } from "@/lib/device/legacy-recovery";
import { loadStore } from "@/lib/store";
import { allOps, closeAllAccountDbs, getMeta, getRow, putMeta, putRow } from "@/lib/sync/idb";
import { OUTBOX_QUEUED_EVENT } from "@/lib/sync/outbox";
import { resetAccountMemory } from "@/tests/helpers/new-page";
import { A, B, clearLegacyOutbox, dbNames, legacyOutbox, refuseStoreWrites, resetBrowserStorage, seedLegacy, waterOp,
  withLegacyDb } from "./_harness";

const LEGACY_STORE = "meal-companion:store:v1";
const [W1, W2, W3] = ["1", "2", "3"].map((n) => `${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`);
const storeWith = (date: string, day: Record<string, unknown>) => JSON.stringify({ version: 1, days: { [date]: day } });
const ls = (k: string) => localStorage.getItem(k);
const readopt = async (h: ReturnType<typeof bindAccount>) => {
  localStorage.removeItem(`smc:device:legacy-adopted:${h.userId}`); return adoptLegacyDevice(h);
};
const putOutbox = (rows: unknown[]) => withLegacyDb(async (db) => { for (const r of rows) await db.put("outbox", r); }, true);
const seedRec = () => putOutbox([waterOp(W1, "2026-09-03", 5, 1), waterOp(W2, "2026-09-04", 6, 2),
  { op_id: "bad", entity: "not_a_table", entity_id: "x", kind: "update", payload: {}, seq: 3 }]);
const recover = (h: ReturnType<typeof bindAccount>, ids: string[], confirm?: string) =>
  recoverHeldLegacyOps(h, ids, confirm === undefined ? undefined : { confirm });

beforeEach(async () => { await closeAllAccountDbs(); unbindAccount(); resetBrowserStorage(); });

describe("legacy adoption (Phase 9 §0.6)", () => {
  it("copies only owned rows/markers without overwriting, holds unowned ops, and keeps smc", async () => {
    await adoptLegacyDevice(bindAccount(A));
    expect([(await dbNames()).includes("smc"), await legacyHeldCount()]).toEqual([false, 0]);
    unbindAccount(); localStorage.clear(); await seedLegacy(); const a = bindAccount(A); await adoptLegacyDevice(a);
    expect(await getRow(a, "plan_days", "2026-09-01")).toMatchObject({ user_id: A });
    expect([await getRow(a, "plan_days", "2026-09-02"), await getRow(a, "water_log", "2026-09-03"),
      await getMeta(a, `grandfathered_eaten:${A}`), await getMeta(a, "cursor")]).toEqual([undefined, undefined, true, undefined]);
    await putRow(a, "plan_days", "2026-09-01", { local_date: "2026-09-01", user_id: A, rev: 9 });
    await readopt(a); expect(await getRow(a, "plan_days", "2026-09-01")).toMatchObject({ rev: 9 });
    expect(await allOps(a)).toEqual([]);
    const b = bindAccount(B); await adoptLegacyDevice(b);
    expect([await allOps(b), await legacyHeldCount()]).toEqual([[], 1]);
    expect(HELD_LINE(1)).toBe("1 changes from before the update are held on this phone.");
    await clearLegacyOutbox(); await readopt(b);
    expect([await dbNames(), await legacyHeldCount()]).toEqual([expect.arrayContaining(["smc"]), 0]);
    await withLegacyDb((db) => db.put("outbox", waterOp("late", "2026-09-04", 1, 2, 0))); await readopt(b);
    expect([await dbNames(), await legacyHeldCount()]).toEqual([expect.arrayContaining(["smc"]), 1]);
  });

  it.each(["pending_log_entries", "pending_weigh_ins", "pending_target_revisions", "pending_future_queue"])(
    "keeps smc when outbox is empty but meta %s holds a record", async (key) => {
      await seedLegacy(); await clearLegacyOutbox();
      await withLegacyDb((db) => db.put("meta", [{ userId: null, ownerId: null, entryId: "e1", requestId: "r1" }], key));
      await adoptLegacyDevice(bindAccount(A));
      expect(await dbNames()).toContain("smc"); expect(await legacyHeldCount()).toBeGreaterThan(0);
    });

  it("adopts owned pending records without overwriting and handles caches/held blobs", async () => {
    await seedLegacy();
    await withLegacyDb(async (db) => {
      await db.put("meta", [{ entryId: "eA", userId: A, confirmed: false, state: "in_flight" },
        { entryId: "eB", userId: B, confirmed: false, state: "in_flight" },
        { entryId: "eN", userId: null, confirmed: false, state: "in_flight" }], "pending_log_entries");
      await db.put("meta", [{ userId: A, request: { localDate: "2026-09-20", lb: 150, tz: "UTC" } }], "pending_weigh_ins");
      await db.put("meta", [{ ownerId: B, requestId: "rB", body: {} }], "pending_target_revisions");
    });
    const transcript = JSON.stringify({ messages: [{ id: "m1" }], actions: [{ status: "applied" }] });
    const mark = JSON.stringify({ status: "applied", token: { kind: "log", entryId: "e1" } });
    const held = [["smc:draft:d1", "{}"], ["smc:pending_scans", "[]"], [LEGACY_STORE, "{}"],
      ["smc:coach:t1", transcript], ["smc:coach-action:x1", mark]];
    localStorage.setItem("smc:coach:current:someone", "t1"); localStorage.setItem("smc:health_daily", "{}");
    for (const [k, v] of held) localStorage.setItem(k, v);
    const a = bindAccount(A); await adoptLegacyDevice(a);
    expect((await getMeta<{ entryId: string }[]>(a, "pending_log_entries"))!.map((r) => r.entryId)).toEqual(["eA"]);
    expect([await getMeta(a, "pending_weigh_ins"), await getMeta(a, "pending_target_revisions")])
      .toEqual([expect.objectContaining({ length: 1 }), undefined]);
    expect([await dbNames(), ls("smc:health_daily"), ls("smc:coach:current:someone"), ls(`smc:u:${A}:coach:t1`)])
      .toEqual([expect.arrayContaining(["smc"]), null, "t1", null]);
    for (const [k, v] of held) expect([ls(k), ls(`smc:legacy:${k}`)]).toEqual([null, v]);
    await putMeta(a, "pending_log_entries", [{ entryId: "eA", userId: A, state: "stale", attempts: 20 }]);
    await readopt(a);
    expect(await getMeta(a, "pending_log_entries")).toEqual([{ entryId: "eA", userId: A, state: "stale", attempts: 20 }]);
  });

  it.each([
    ["B first then A with eaten ticks", false, { eaten: { "meal-1": "2026-09-01T12:00:00Z" } }],
    ["only A recorded on phone", true, { extras: [{ id: "x1", name: "Label meal" }] }],
    ["A and B both recorded on phone", false, { extras: [{ id: "x1", name: "Label meal" }] }],
  ])("gives ownerless legacy store blob to nobody (%s)", async (_name, onlyA, day) => {
    await seedLegacy();
    if (onlyA) await withLegacyDb((db) => db.delete("plan_days", "2026-09-02"));
    localStorage.setItem(`meal-companion:onboarding-disposition:${A}`, "{}");
    localStorage.setItem(LEGACY_STORE, storeWith("2026-09-01", day));
    localStorage.setItem("smc:draft:d1", '{"draft":1}'); localStorage.setItem("smc:pending_scans", '[{"gtin14":"1"}]');
    const [first, second] = onlyA ? [A, B] : [B, A];
    const h1 = bindAccount(first); await adoptLegacyDevice(h1);
    expect([await allOps(h1), loadStore().days["2026-09-01"], ls(`smc:u:${first}:store`), ls(`smc:u:${first}:draft:d1`),
      ls(`smc:u:${first}:pending_scans`), ls("smc:legacy:smc:draft:d1"), ls("smc:legacy:smc:pending_scans")])
      .toEqual([[], undefined, null, null, null, '{"draft":1}', '[{"gtin14":"1"}]']);
    expect(ls(`smc:legacy:${LEGACY_STORE}`)).not.toBeNull();
    unbindAccount(); resetAccountMemory(); const h2 = bindAccount(second); await adoptLegacyDevice(h2);
    expect([await allOps(h2), loadStore().days["2026-09-01"]]).toEqual([[], undefined]);
  });

  it("keeps existing store, is idempotent, and aborts cleanly on mid-run switch", async () => {
    localStorage.setItem(`meal-companion:onboarding-disposition:${A}`, "{}");
    localStorage.setItem(`smc:u:${A}:store`, storeWith("2026-09-05", { extras: [{ id: "new", name: "New" }] }));
    localStorage.setItem(LEGACY_STORE, storeWith("2026-09-01", { extras: [{ id: "old", name: "Old" }] }));
    await seedLegacy(); const a = bindAccount(A); await adoptLegacyDevice(a);
    expect(Object.keys(loadStore().days)).toEqual(["2026-09-05"]);
    expect(await adoptLegacyDevice(a)).toMatchObject({ copied: 0, heldOps: 1 });
    resetBrowserStorage(); await closeAllAccountDbs(); unbindAccount(); await seedLegacy();
    const run = adoptLegacyDevice(bindAccount(A)); bindAccount(B);
    await expect(run).resolves.toMatchObject({ copied: 0 });
    unbindAccount(); const a2 = bindAccount(A); expect(ls(`smc:device:legacy-adopted:${A}`)).toBeNull();
    await adoptLegacyDevice(a2); expect(await getRow(a2, "plan_days", "2026-09-01")).toMatchObject({ user_id: A });
  });
});

describe("held legacy op recovery (W055)", () => {
  it("lists summaries read-only, dry-runs by default, recovers once, and enforces console/order", async () => {
    expect([await listHeldLegacyOps(), (await dbNames()).includes("smc")]).toEqual([[], false]);
    await seedRec(); const before = await legacyOutbox(); const list = await listHeldLegacyOps();
    expect(list).toEqual([
      { op_id: W1, entity: "water_log", entity_id: "2026-09-03", kind: "update",
        client_ts: "2026-09-03T08:00:00Z", recoveredInto: null, valid: true },
      { op_id: W2, entity: "water_log", entity_id: "2026-09-04", kind: "update",
        client_ts: "2026-09-04T08:00:00Z", recoveredInto: null, valid: true },
      { op_id: "bad", entity: "not_a_table", entity_id: "x", kind: "update",
        client_ts: null, recoveredInto: null, valid: false },
    ]);
    expect([JSON.stringify(list).includes("cups"), await legacyOutbox()]).toEqual([false, before]);
    const a = bindAccount(A); await adoptLegacyDevice(a);
    for (const c of [undefined, "yes"]) {
      expect([await recover(a, [W1], c), await allOps(a), await legacyHeldCount()])
        .toEqual([{ dryRun: true, recovered: [W1], skipped: [] }, [], 3]);
    }
    const heard = vi.fn(); window.addEventListener(OUTBOX_QUEUED_EVENT, heard);
    try { expect(await recover(a, [W1], RECOVER_CONFIRM)).toEqual({ dryRun: false, recovered: [W1], skipped: [] }); }
    finally { window.removeEventListener(OUTBOX_QUEUED_EVENT, heard); }
    expect(heard).toHaveBeenCalled();
    expect(await allOps(a)).toMatchObject([{ op_id: W1, user_id: A, entity: "water_log", kind: "update",
      payload: { local_date: "2026-09-03", cups: 5 }, attempts: 0 }]);
    expect([await legacyOutbox(), await legacyHeldCount()]).toEqual([before, 2]);
    expect((await listHeldLegacyOps() as { op_id: string; recoveredInto: string | null }[])
      .find((o) => o.op_id === W1)?.recoveredInto).toBe(A);
    expect(await recover(a, ["bad", "nope"], RECOVER_CONFIRM)).toEqual({ dryRun: false, recovered: [],
      skipped: [{ op_id: "bad", reason: "malformed" }, { op_id: "nope", reason: "not_held" }] });
    const b = bindAccount(B);
    expect([await recover(b, [W1], RECOVER_CONFIRM), await allOps(b)])
      .toEqual([{ dryRun: false, recovered: [], skipped: [{ op_id: W1, reason: "already_recovered" }] }, []]);
  });

  it("supports console entry, queue order, quota rollback, and partial resume", async () => {
    await putOutbox([waterOp(W3, "2026-09-03", 3, 7), waterOp(W1, "2026-09-03", 5, 2), waterOp(W2, "2026-09-04", 6, 4)]);
    const target: Record<string, unknown> = {}; installHeldChangesConsole(target);
    const api = target.smcHeldChanges as { recover: (ids: string[], c?: string) => Promise<unknown> };
    await expect(api.recover([W1], RECOVER_CONFIRM)).rejects.toThrow(/Sign in/);
    const a = bindAccount(A);
    await expect(api.recover([W3, W1], RECOVER_CONFIRM)).resolves.toMatchObject({ recovered: [W1, W3] });
    expect((await allOps(a)).map((o) => o.op_id)).toEqual([W1, W3]);
    const full = refuseStoreWrites();
    try { await expect(recover(a, [W2], RECOVER_CONFIRM)).rejects.toThrow(); } finally { full.recover(); }
    expect((await allOps(a)).map((o) => o.op_id)).toEqual([W1, W3]);
    localStorage.setItem(`smc:device:legacy-recovered:${W2}`, A);
    expect((await recover(a, [W2], RECOVER_CONFIRM)).recovered).toEqual([W2]);
    expect((await allOps(a)).map((o) => o.op_id)).toEqual([W1, W3, W2]);
  });

  it.each([["non-uuid op id", { op_id: "w-old" }], ["negative base_rev", { base_rev: -1 }],
    ["fractional base_rev", { base_rev: 1.5 }], ["bad timestamp", { client_ts: "yesterday" }],
    ["key mismatch", { entity_id: "2026-01-01" }]])("keeps %s held", async (_name, patch) => {
    const row = { ...waterOp(W1, "2026-09-03", 5, 1), ...patch };
    await putOutbox([row]); const a = bindAccount(A);
    expect((await recover(a, [row.op_id], RECOVER_CONFIRM)).skipped).toEqual([{ op_id: row.op_id, reason: "malformed" }]);
    expect([await allOps(a), await legacyHeldCount()]).toEqual([[], 1]);
  });
});

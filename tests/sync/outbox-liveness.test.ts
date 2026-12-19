// W026 (A079, A076, A074, A137, P09, B234): outbox order, whole-batch refusals, atomic rebase, parking & cursor floor.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allOps, getCursor, getRow, putRow, setCursor, type OutboxOp } from "@/lib/sync/idb";
import { SyncHttpError } from "@/lib/sync/client";
import { drainOutbox, enqueue, enqueueWithRow, type PushFn } from "@/lib/sync/outbox";
import { serverTimestampOf } from "@/lib/sync/outbox-conflict";
import type { SyncOp } from "@/lib/sync/types";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import type { AccountHandle } from "@/lib/device/account";
import { appliedOp, conflictEntity, opsRes, waterOp } from "./_fixtures";
import { freshSync } from "./_harness";

let h: AccountHandle;
const [DAY, REF] = [24 * 60 * 60 * 1000, "0b0c3a52-1d5e-4b7c-8a0f-2f3e4d5c6b7a"];
const applyAll: PushFn = async (ops) => opsRes(ops.map((o) => appliedOp(o.op_id)));
const withBuild = (build: string): PushFn => async (ops) => opsRes(ops.map((o) => appliedOp(o.op_id)), build);
const qDays = async (days: string[], at = 1_000) => { for (const d of days) await enqueue(h, waterOp(d, 3), at); };
const firstOp = async () => (await allOps(h))[0];
const erroring = (retryable: boolean, build?: string): PushFn => async (ops) =>
  opsRes(ops.map((o) => ({ op_id: o.op_id, status: "error" as const, message: "db", ...(retryable ? { retryable: true } : {}) })), build);
const drainMax = async (push: PushFn, n: number) => {
  for (let i = 0; i < n; i += 1) {
    const next = Math.max(...(await allOps(h)).map((o) => o.next_attempt_at));
    await drainOutbox(h, push, () => next);
  }
};

beforeEach(async () => { h = await freshSync({ mockRandom: true }); });
afterEach(() => { vi.restoreAllMocks(); });

describe("per-row order (A079) & atomic conflict rebase (A074)", () => {
  it("never sends a delete ahead of a create that is backing off", async () => {
    const server = new FakeSyncServer();
    await enqueueWithRow(h, { food_ref_id: REF, sort: 1 }, { op_id: crypto.randomUUID(), entity: "favorites_foods",
      entity_id: REF, kind: "create", base_rev: null, payload: { food_ref_id: REF, sort: 1 },
      client_ts: "2026-10-11T08:00:00.000Z" }, 1_000);
    const sent: SyncOp[][] = [];
    await drainOutbox(h, async (ops) => {
      sent.push(ops); return opsRes(ops.map((o) => ({ op_id: o.op_id, status: "error" as const, message: "blip" })));
    }, () => 2_000);
    const backingOff = await firstOp(); expect(backingOff.next_attempt_at).toBeGreaterThan(2_000);
    await enqueue(h, { op_id: crypto.randomUUID(), entity: "favorites_foods", entity_id: REF,
      kind: "delete", base_rev: 1, payload: {}, client_ts: "2026-10-11T08:00:01.000Z" }, 2_500);
    const real: PushFn = async (ops) => { sent.push(ops); return opsRes(ops.map((o) => server.apply(o))); };
    expect((await drainOutbox(h, real, () => 2_600)).pushed).toBe(0);
    await drainOutbox(h, real, () => backingOff.next_attempt_at);
    await drainOutbox(h, real, () => backingOff.next_attempt_at + 1);
    expect(sent.slice(1).map((ops) => ops.map((o) => o.kind))).toEqual([["create"], ["delete"]]);
    expect([await allOps(h), server.row("favorites_foods", REF)?.deleted_at, (await getRow(h, "favorites_foods", REF))?.deleted_at])
      .toEqual([[], expect.any(String), expect.any(String)]);
  });
  it("leaves exactly the refused op when a conflict rebase write fails part way", async () => {
    const op = waterOp("2026-10-01", 5);
    await enqueueWithRow(h, { local_date: "2026-10-01", cups: 5, rev: 1 }, op, 1_000);
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const row = value as Partial<OutboxOp>;
      if (this.name === "outbox" && row.op_id && row.op_id !== op.op_id) throw new DOMException("crash", "UnknownError");
      return put.call(this, value, key);
    });
    await expect(drainOutbox(h, async (ops) => opsRes([conflictEntity("water_log", 3,
      { local_date: "2026-10-01", cups: 2, rev: 3 }, ops[0].op_id)]), () => 2_000)).rejects.toThrow();
    vi.mocked(IDBObjectStore.prototype.put).mockRestore();
    expect(await allOps(h)).toMatchObject([{ op_id: op.op_id, payload: { cups: 5 } }]);
  });
});

describe("whole-batch refusals (A076)", () => {
  it("charges no op on repeated 401s or single 403/404/405", async () => {
    await qDays(["2026-10-01", "2026-10-02", "2026-10-03"]);
    await drainMax(async () => { throw new SyncHttpError(401, "unauthorized"); }, 5);
    for (const op of await allOps(h)) {
      expect(op).toMatchObject({ error_attempts: 0, attempts: 5 });
      expect(op.next_attempt_at).toBeLessThan(10 * 60_000);
    }
    for (const status of [403, 404, 405]) {
      h = await freshSync({ mockRandom: true }); await qDays(["2026-10-01"]);
      await drainOutbox(h, async () => { throw new SyncHttpError(status, "refused"); }, () => 2_000);
      expect(await firstOp()).toMatchObject({ error_attempts: 0, attempts: 1 });
    }
  });
  it("splits a 400 to the one bad op and charges nothing when a split hits offline", async () => {
    const days = ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05"];
    await qDays(days); const bad = (await allOps(h))[3].op_id; const reqs: number[] = [];
    expect(await drainOutbox(h, async (ops) => {
      reqs.push(ops.length);
      if (ops.some((o) => o.op_id === bad)) throw new SyncHttpError(400, "bad request");
      return applyAll(ops);
    }, () => 2_000)).toMatchObject({ applied: 4, errored: 1, failed: true });
    expect(await allOps(h)).toMatchObject([{ op_id: bad, error_attempts: 1, attempts: 0 }]);
    expect(reqs.length).toBeLessThanOrEqual(2 * Math.ceil(Math.log2(days.length)) + 1);

    h = await freshSync({ mockRandom: true }); await qDays(["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"]);
    let calls = 0;
    await drainOutbox(h, async () => {
      throw (++calls === 1 ? new SyncHttpError(400, "bad request") : new Error("offline"));
    }, () => 2_000);
    for (const op of await allOps(h)) expect(op).toMatchObject({ error_attempts: 0, attempts: 1 });
  });
});

describe("parked ops (A137), restore cursor floor (P09) & conflict timestamp (B234)", () => {
  it("never parks retryable errors; releases parked ops on new build (or null build); keeps held settings op", async () => {
    await qDays(["2026-10-01"]); await drainMax(erroring(true), 6);
    const retry = await firstOp(); expect(retry).toMatchObject({ error_attempts: 0, attempts: 6 });
    expect(retry.next_attempt_at).toBeLessThan(DAY);

    h = await freshSync({ mockRandom: true }); await qDays(["2026-10-01", "2026-10-02"]);
    const first = await firstOp();
    for (let i = 0; i < 3; i += 1) {
      const [op] = (await allOps(h)).filter((o) => o.op_id === first.op_id);
      await drainOutbox(h, async (ops) => opsRes(ops.map((o) => o.op_id === first.op_id
        ? { op_id: o.op_id, status: "error" as const, message: "bug" } : appliedOp(o.op_id)), "build-a"), () => op.next_attempt_at);
    }
    const parked = await firstOp(); expect(parked).toMatchObject({ error_attempts: 3, parked_build: "build-a" });
    expect(parked.next_attempt_at).toBeGreaterThan(300 * DAY);
    await qDays(["2026-10-03"], 10_000); await drainOutbox(h, withBuild("build-a"), () => 20_000);
    expect((await firstOp()).next_attempt_at).toBeGreaterThan(300 * DAY);
    await qDays(["2026-10-04"], 30_000); await drainOutbox(h, withBuild("build-b"), () => 40_000);
    expect(await firstOp()).toMatchObject({ op_id: first.op_id, error_attempts: 0, attempts: 0, next_attempt_at: 40_000 });
    expect((await firstOp()).parked_build).toBeUndefined();
    const sent: string[] = [];
    await drainOutbox(h, async (ops) => { sent.push(...ops.map((o) => o.op_id)); return applyAll(ops); }, () => 40_001);
    expect(sent).toEqual([first.op_id]);

    h = await freshSync({ mockRandom: true }); await qDays(["2026-10-01"]); await drainMax(erroring(false), 3);
    expect((await firstOp()).parked_build).toBeNull();
    await qDays(["2026-10-02"], 50_000); await drainOutbox(h, withBuild("build-a"), () => 60_000);
    expect(await firstOp()).toMatchObject({ error_attempts: 0, next_attempt_at: 60_000 });

    h = await freshSync({ mockRandom: true });
    await enqueue(h, { op_id: crypto.randomUUID(), entity: "user_settings", entity_id: "settings", kind: "update",
      base_rev: 4, payload: { height_cm: 170 }, client_ts: "2026-10-11T08:00:00.000Z" }, 1_000);
    await qDays(["2026-10-02"]); await drainOutbox(h, withBuild("build-a"), () => 2_000);
    expect((await firstOp()).entity).toBe("user_settings"); expect((await firstOp()).next_attempt_at).toBeGreaterThan(300 * DAY);
  });
  it("floors restore seq 0 at cursor 0, rewinds seq 12 to 11, and uses conflict `at` timestamp", async () => {
    for (const [start, seq, expected] of [[0, 0, 0], [40, 12, 11]]) {
      h = await freshSync({ mockRandom: true }); await setCursor(h, start);
      await enqueue(h, { op_id: crypto.randomUUID(), entity: "favorites_foods", entity_id: REF,
        kind: "restore", base_rev: 1, payload: {}, client_ts: "2026-10-11T08:00:00.000Z" }, 1_000);
      await drainOutbox(h, async (ops) => opsRes([appliedOp(ops[0].op_id, 1, seq)]), () => 2_000);
      await expect(getCursor(h)).resolves.toBe(expected);
      if (start === 0) await expect(allOps(h)).resolves.toEqual([]);
    }
    const row = { updated_at: "2026-10-11T09:00:00.000Z" };
    expect([serverTimestampOf(row, "f", "2026-10-11T07:00:00.000Z"), serverTimestampOf(row, "f", "bad"), serverTimestampOf({}, "f")])
      .toEqual(["2026-10-11T07:00:00.000Z", "2026-10-11T09:00:00.000Z", "f"]);
    h = await freshSync({ mockRandom: true });
    await putRow(h, "water_log", "2026-10-01", { local_date: "2026-10-01", cups: 2, goal_cups: 12, rev: 1 });
    await enqueue(h, waterOp("2026-10-01", 2, { payload: { local_date: "2026-10-01", cups: 2, goal_cups: 12 } }), 1_000);
    await drainOutbox(h, async (ops) => opsRes([{ ...conflictEntity("water_log", 2,
      { local_date: "2026-10-01", cups: 1, goal_cups: 8, rev: 2 }, ops[0].op_id), at: "2026-10-11T07:00:00.000Z" } as never]),
    () => Date.parse("2026-10-11T10:00:00.000Z"));
    expect(await firstOp()).toMatchObject({ base_rev: 2, payload: { goal_cups: 12, cups: 2 } });
  });
});

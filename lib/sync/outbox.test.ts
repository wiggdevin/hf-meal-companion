import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allOps, appendOp, getCursor, getRow, putOp, putRow, setCursor } from "./idb";
import { SyncHttpError } from "./client";
import { backoffMs, drainOutbox, enqueue, enqueueWithRow, MAX_PUSH_BYTES, OUTBOX_QUEUED_EVENT,
  pendingCount, retryParked, type PushFn } from "./outbox";
import { applyFoodMembershipResult } from "./outbox-membership";
import type { Entity, OpResult, SyncOp } from "./types";
import type { AccountHandle } from "@/lib/device/account";
import { appliedResults, DAY, freshAccount, opsResponse, WATER_OP as OP } from "@/tests/helpers/coloc-sync-harness";

let h: AccountHandle;
const [FOOD_ID, PARK_FLOOR] = ["44444444-4444-4444-8444-444444444444", 300 * 24 * 3600 * 1000];
const dayAfter = (s: string, d: number) => new Date(Date.parse(`${s}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
const enq = (over: Partial<SyncOp> = {}, at = 1_000) => enqueue(h, { ...OP, ...over }, at);
const drain = (push: PushFn, now = 2_000) => drainOutbox(h, push, () => now);
const oneRes = (res: Record<string, unknown>): PushFn => async (ops) => opsResponse([{ op_id: ops[0].op_id, ...res } as OpResult]);
const conflict = (entity: Entity, current: Record<string, unknown>) => oneRes({ status: "conflict", entity, current_rev: 5, current });
const applyAll: PushFn = async (ops) => opsResponse(appliedResults(ops));
const water = (cups = 4, rev = 1) => putRow(h, "water_log", DAY, { local_date: DAY, cups, rev });
const firstOp = async () => (await allOps(h))[0];
const foodDel: SyncOp = { op_id: "55555555-5555-4555-8555-555555555555", entity: "user_foods",
  entity_id: FOOD_ID, kind: "delete", base_rev: 1, payload: {}, client_ts: OP.client_ts };
const foodRestore: SyncOp = { ...foodDel, op_id: "66666666-6666-4666-8666-666666666666", kind: "restore" };
const badReq: PushFn = async () => { throw new SyncHttpError(400, "bad request"); };
beforeEach(async () => { h = await freshAccount(); vi.spyOn(Math, "random").mockReturnValue(1); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("backoffMs & queued-op signal", () => {
  it("doubles from 1 s and stops at 60 s at top of band", () => {
    expect([[1, 2, 3, 4].map((n) => backoffMs(n, () => 1)), backoffMs(10, () => 1)]).toEqual([[1_000, 2_000, 4_000, 8_000], 60_000]);
  });
  it("never waits less than half the planned delay, nor over the cap", () => {
    expect([[1, 2, 3, 4].map((n) => backoffMs(n, () => 0)), backoffMs(10, () => 0)]).toEqual([[500, 1_000, 2_000, 4_000], 30_000]);
    expect(backoffMs(10, () => 0.999)).toBeLessThanOrEqual(60_000);
  });
  it("spreads phones that failed together instead of lockstep", () => {
    expect([0, 0.25, 0.5, 0.75].map((r) => backoffMs(3, () => r))).toEqual([2_000, 2_500, 3_000, 3_500]);
  });
  it.each([["enqueue", () => enqueue(h, OP)], ["enqueueWithRow", () => enqueueWithRow(h, { local_date: DAY, cups: 4 }, OP)]] as const)(
    "announces %s", async (_n, act) => {
      const types: string[] = []; vi.stubGlobal("dispatchEvent", (e: Event) => { types.push(e.type); return true; });
      await act(); expect(types).toEqual([OUTBOX_QUEUED_EVENT]);
    });
  it("queues an op and counts it as pending", async () => {
    expect([await enq({}, 5_000), await pendingCount(h)])
      .toEqual([expect.objectContaining({ seq: 1, next_attempt_at: 5_000, attempts: 0 }), 1]);
  });
  it("refuses mismatched entity_id", async () => { await expect(enq({ entity_id: "2026-09-12" })).rejects.toThrow(/entity_id/); });
  it("accepts delete with empty payload", async () => {
    expect((await enq({ kind: "delete", payload: {} }, 5_000)).kind).toBe("delete");
  });
  it("leaves one row when queued twice", async () => { await enq(); await enq({}, 5_000); expect(await allOps(h)).toHaveLength(1); });
  it("keeps first row position and attempt count", async () => {
    const first = await enq(); await putOp(h, { ...first, attempts: 2, next_attempt_at: 9_000 });
    expect(await enq({}, 5_000)).toMatchObject({ seq: first.seq, attempts: 2, next_attempt_at: 9_000 });
  });
  it("still takes the newer payload", async () => {
    await enq(); await enq({ payload: { local_date: DAY, cups: 9 } }, 5_000);
    expect((await firstOp()).payload).toEqual({ local_date: DAY, cups: 9 });
  });
});
describe("drainOutbox", () => {
  it("applies a result and bumps the local rev", async () => {
    await water(3); await enq(); expect(await drain(oneRes({ status: "applied", rev: 2, seq: 17 })))
      .toMatchObject({ pushed: 1, applied: 1, failed: false });
    expect([await getRow(h, "water_log", DAY), await pendingCount(h)]).toEqual([{ local_date: DAY, cups: 4, rev: 2 }, 0]);
  });
  it("merges a conflict, rebases and re-queues one op", async () => {
    await water(); await enq(); expect(await drain(conflict("water_log", { local_date: DAY, cups: 7, rev: 5 })))
      .toMatchObject({ conflicts: 1, applied: 0 });
    const q = await firstOp();
    expect([q.base_rev, q.payload, q.op_id !== OP.op_id]).toEqual([5, expect.objectContaining({ cups: 7 }), true]);
    expect(await getRow(h, "water_log", DAY)).toMatchObject({ cups: 7, rev: 5 });
  });
  it("rebases on the op's intent, not on the server row in the mirror", async () => {
    await putRow(h, "plan_days", DAY, { local_date: DAY, floor_day: false, rev: 5 });
    await enq({ op_id: "77777777-7777-4777-8777-777777777777", entity: "plan_days", payload: { local_date: DAY, floor_day: true } });
    await drain(conflict("plan_days", { local_date: DAY, floor_day: false, rev: 5, updated_at: "2026-09-11T09:00:00.000Z" }));
    expect([await allOps(h), (await firstOp()).payload]).toEqual([[expect.anything()], expect.objectContaining({ floor_day: true })]);
  });
  it("keeps both notes when the mirror already holds the server's note", async () => {
    const FOOD_REF = "88888888-8888-4888-8888-888888888888";
    await putRow(h, "user_food_prefs", FOOD_REF, { food_ref_id: FOOD_REF, note: "fine on 9/04", rev: 5 });
    await enq({ op_id: "99999999-9999-4999-8999-999999999999", entity: "user_food_prefs", entity_id: FOOD_REF,
      payload: { food_ref_id: FOOD_REF, note: "hurt on 9/12" } });
    await drain(conflict("user_food_prefs",
      { food_ref_id: FOOD_REF, note: "fine on 9/04", rev: 5, updated_at: "2026-09-11T09:00:00.000Z" }));
    expect((await firstOp()).payload.note).toBe("fine on 9/04\nhurt on 9/12");
  });
  it("strips server-owned columns from the rebased payload", async () => {
    await water(); await enq();
    await drain(conflict("water_log", { local_date: DAY, cups: 7, rev: 5, seq: 41, user_id: "u1",
      created_at: "2026-09-01T00:00:00.000Z", updated_at: "2026-09-11T09:00:00.000Z" }));
    expect(Object.keys((await firstOp()).payload).sort()).toEqual(["cups", "local_date"]);
  });
  type Check = { waterGone?: boolean; warn?: boolean; requeued?: boolean; cursor?: number;
    food?: Record<string, unknown> | null; drain?: Record<string, unknown> };
  it.each<[string, () => Promise<unknown>, Record<string, unknown>, number, Check]>([
    ["drops local row on 'deleted'", async () => { await water(); await enq(); },
      { status: "deleted", entity: "water_log", deleted_at: "2026-09-11T09:00:00.000Z" }, 0, { waterGone: true }],
    ["drops op on 'duplicate'", () => enq(), { status: "duplicate" }, 0, { drain: { dropped: 1 } }],
    ["re-queues update as create on 'gone'", () => enq(), { status: "gone" }, 1,
      { drain: { dropped: 0, errored: 1 }, requeued: true }],
    ["drops delete op on 'gone' and clears mirror", async () => {
      await water(); await enq({ op_id: "22222222-2222-4222-8222-222222222222", kind: "delete", payload: {} });
    }, { status: "gone" }, 0, { waterGone: true }],
    ["drops op and warns on 'unsupported'", async () => { vi.spyOn(console, "warn").mockImplementation(() => {}); await enq(); },
      { status: "unsupported" }, 0, { drain: { dropped: 1 }, warn: true }],
    ["applied + delete tombstones local row", async () => {
      await putRow(h, "user_foods", FOOD_ID, { id: FOOD_ID, name: "Rice", rev: 1, deleted_at: null });
      await enqueue(h, foodDel, 1_000);
    }, { status: "applied", rev: 2, seq: 20 }, 0, { food: { name: "Rice", rev: 2, deleted_at: expect.any(String) } }],
    ["applied + restore clears tombstone when row exists", async () => {
      await putRow(h, "user_foods", FOOD_ID, { id: FOOD_ID, name: "Rice", rev: 2, deleted_at: "2026-09-10T00:00:00.000Z" });
      await enqueue(h, foodRestore, 1_000);
    }, { status: "applied", rev: 3, seq: 21 }, 0, { food: { name: "Rice", rev: 3, deleted_at: null } }],
    ["applied + restore with no local row rolls cursor back", async () => {
      await setCursor(h, 25); await enqueue(h, foodRestore, 1_000);
    }, { status: "applied", rev: 3, seq: 21 }, 0, { food: null, cursor: 20 }],
  ])("%s", async (_n, setup, res, expPending, check) => {
    await setup(); const out = await drain(oneRes(res));
    if (check.drain) expect(out).toMatchObject(check.drain);
    expect(await pendingCount(h)).toBe(expPending);
    if (check.waterGone) expect(await getRow(h, "water_log", DAY)).toBeUndefined();
    if (check.warn) expect(console.warn).toHaveBeenCalled();
    if (check.requeued) expect(await firstOp()).toMatchObject({ op_id: OP.op_id, kind: "create", base_rev: null });
    if (check.requeued) expect((await firstOp()).payload).toEqual(OP.payload);
    if (check.food === null) expect(await getRow(h, "user_foods", FOOD_ID)).toBeUndefined();
    if (check.food) expect(await getRow(h, "user_foods", FOOD_ID)).toMatchObject(check.food);
    if (check.cursor !== undefined) expect(await getCursor(h)).toBe(check.cursor);
  });
  it("retries 'error' with backoff, then parks after three attempts", async () => {
    await enq(); const fail = oneRes({ status: "error", message: "db is down" });
    expect((await drain(fail, 2_000)).errored).toBe(1);
    expect(await firstOp()).toMatchObject({ error_attempts: 1, next_attempt_at: 3_000 });
    await drain(fail, 3_000); expect((await drain(fail, 100_000)).errored).toBe(1);
    const parked = await firstOp();
    expect([parked.error_attempts, parked.next_attempt_at > 100_000 + PARK_FLOOR, await pendingCount(h)]).toEqual([3, true, 1]);
    expect((await drain(async () => { throw new Error("must not be called"); }, 200_000)).pushed).toBe(0);
  });
  it.each<[string, PushFn, Record<string, unknown>]>([
    ["backs off when push throws", async () => { throw new Error("offline"); }, { attempts: 1, next_attempt_at: 3_000 }],
    ["backs off a 5xx push like a dead network", async () => { throw new SyncHttpError(503, "down"); },
      { attempts: 1, error_attempts: 0, next_attempt_at: 3_000 }],
    ["backs off an op with no server result", async () => opsResponse([]), { attempts: 1, next_attempt_at: 3_000 }],
  ])("%s", async (_n, push, expOp) => {
    await enq(); expect(await drain(push)).toMatchObject({ failed: true, retryAfterMs: 1_000 });
    expect(await firstOp()).toMatchObject(expOp);
  });
  it("skips an op still backing off", async () => {
    await enq({}, 10_000); let calls = 0;
    expect([(await drain(async () => { calls += 1; return opsResponse([]); })).pushed, calls, await pendingCount(h)])
      .toEqual([0, 0, 1]);
  });
  it("pushes at most 200 ops in one request, in queue order", async () => {
    for (let i = 0; i < 205; i += 1) {
      const d = dayAfter("2026-01-01", i);
      await enq({ op_id: crypto.randomUUID(), entity_id: d, payload: { local_date: d, cups: i } });
    }
    let seen: SyncOp[] = []; await drain(async (ops) => { seen = ops; return applyAll(ops); });
    expect([seen.length, seen[0].payload, await pendingCount(h)]).toEqual([200, { local_date: "2026-01-01", cups: 0 }, 5]);
  });
  it("keeps transport and server-error counters apart", async () => {
    await enq(); const offline: PushFn = async () => { throw new Error("offline"); };
    await drain(offline, 2_000); await drain(offline, 10_000);
    expect((await drain(oneRes({ status: "error", message: "db is down" }), 100_000)).errored).toBe(1);
    const op = await firstOp();
    expect([op.attempts, op.error_attempts, op.next_attempt_at < 100_000 + 86_400_000]).toEqual([2, 1, true]);
  });
  it("parks a 4xx push instead of retrying it forever", async () => {
    await enq(); await drain(badReq, 2_000); expect(await firstOp()).toMatchObject({ error_attempts: 1, attempts: 0 });
    await drain(badReq, 10_000); expect((await drain(badReq, 100_000)).failed).toBe(true);
    const parked = await firstOp();
    expect([parked.error_attempts, parked.next_attempt_at > 100_000 + PARK_FLOOR]).toEqual([3, true]);
  });
  it.each([["splits a batch exceeding body cap", 12, "x".repeat(100_000)],
    ["measures body cap in UTF-8 bytes", 4, "あ".repeat(200_000)]])("%s", async (_n, count, note) => {
    for (let i = 0; i < count; i += 1) await enq({ op_id: crypto.randomUUID(), payload: { local_date: DAY, cups: i, note } });
    let seen: SyncOp[] = []; await drain(async (ops) => { seen = ops; return applyAll(ops); });
    expect([seen.length > 0, seen.length < count]).toEqual([true, true]);
    expect(new TextEncoder().encode(JSON.stringify({ ops: seen })).length).toBeLessThanOrEqual(MAX_PUSH_BYTES);
  });
  it("ignores malformed result entry", async () => {
    await enq(); expect([(await drain(async () => opsResponse([null as unknown as OpResult]))).failed, await pendingCount(h)])
      .toEqual([true, 1]);
  });
  it("brings parked ops back and leaves backing-off ones alone", async () => {
    await enq(); for (const now of [2_000, 10_000, 100_000]) await drain(badReq, now);
    await enq({ op_id: crypto.randomUUID() }, 200_000);
    expect([await retryParked(h, () => 200_000), await firstOp()])
      .toEqual([1, expect.objectContaining({ attempts: 0, error_attempts: 0, next_attempt_at: 200_000 })]);
  });
  it("hands every op to push with user_id equal to the handle's account", async () => {
    await enq(); await enq({ op_id: crypto.randomUUID(), entity_id: "2026-09-12", payload: { local_date: "2026-09-12", cups: 4 } });
    let sent: { user_id?: string }[] = []; await drain(async (ops) => { sent = ops; return opsResponse([]); });
    expect([sent.length, sent.every((o) => o.user_id === h.userId)]).toEqual([2, true]);
  });
  it("keeps a note edit's base on this device", async () => {
    await enqueueWithRow(h, { local_date: DAY, cups: 4 }, { ...OP, note_base: "felt fine" }, 1_000);
    let sent: Record<string, unknown>[] = []; await drain(async (ops) => { sent = ops; return opsResponse([]); });
    expect([sent.length, "note_base" in sent[0], (await firstOp()).note_base]).toEqual([1, false, "felt fine"]);
  });
  it("account_unbound error parks the op and never deletes it", async () => {
    await enq();
    for (let i = 0; i < 5; i += 1) {
      const q = await firstOp();
      await drain(async () => opsResponse([{ op_id: q.op_id, status: "error", message: "account_unbound" }]), q.next_attempt_at);
    }
    expect([(await firstOp()).op_id, (await firstOp()).next_attempt_at > PARK_FLOOR]).toEqual([OP.op_id, true]);
  });
  it("removes an applied food_membership op without creating a mirror row", async () => {
    const queued = await appendOp(h, { ...OP, entity: "food_membership", entity_id: "watermelon", base_rev: null,
      payload: { name_norm: "watermelon", status: "eats", rev: 100 }, client_ts: "2026-09-19T12:00:00.000Z" }, 100);
    const handled = await applyFoodMembershipResult(h, { op_id: queued.op_id, status: "applied", rev: 100, seq: 1 },
      queued, async () => { throw new Error("applied membership was treated as rejected"); });
    expect([handled, await allOps(h)]).toEqual([true, []]);
  });
});

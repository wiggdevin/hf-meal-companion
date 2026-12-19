/** Audit 2026-12-08 DATA-1: re-log Undo never deletes at a later revision; exact deletes survive races. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, type AccountHandle } from "@/lib/device/account";
import { finishDelete } from "@/lib/log/delete-entry";
import { markDeleted, readPending } from "@/lib/log/pending";
import { UNDO_CONFLICT, batchMessage, entryFingerprint, undoRelog, type RelogBatch } from "@/lib/log/relog-batch";
import { defaultStore, loadStore, saveStore } from "@/lib/store";
import { pullChanges } from "@/lib/sync/client";
import { allOps, closeAccountDb, deleteOp, getCursor, getRow, putRow } from "@/lib/sync/idb";
import { drainOutbox, enqueue } from "@/lib/sync/outbox";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { RICE, entry, item } from "./relog-fixtures";

const mock = vi.hoisted(() => ({ query: null as null | ((f: string) => Promise<{ data: unknown; error: null }>) }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: { getClaims: async () => ({ data: { claims: { sub: TEST_USER } } }) },
  from: () => ({ select: (f: string) => ({ eq: () => ({ maybeSingle: () => mock.query!(f) }) }) }),
}) }));
vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }) }));

let h: AccountHandle;
const id = "3f1b1a2c-0000-4000-8000-0000000000e1", date = "2026-12-08", at = `${date}T12:00:00Z`;
const row = { id, local_date: date, eaten_at: at, slot: "meal-1", title: "Test", rev: 2, deleted_at: null,
  items: [{ id: crypto.randomUUID(), seq: 1, food_ref_id: crypto.randomUUID(), grams: 100, qty: 100, unit: "g", snapshot: {} }] };
const op = { op_id: crypto.randomUUID(), entity: "log_entries" as const, entity_id: id, kind: "delete" as const,
  base_rev: 1, payload: {}, client_ts: at };
const conflict = (op_id: string, rev = 2) => ({ server_time: at,
  results: [{ op_id, status: "conflict" as const, current_rev: rev, current: { ...row, rev }, entity: "log_entries" as const }] });
const gate = <T,>() => { let resolve!: (v: T) => void; return { p: new Promise<T>((r) => { resolve = r; }), resolve }; };

beforeEach(async () => {
  h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); saveStore(defaultStore());
  mock.query = async () => ({ data: row, error: null });
});

describe("Undo revision check & exact-revision deletes", () => {
  it.each([1, undefined] as const)("refuses Undo conflict instead of deleting at rev 2 (rev: %s)", async (rev) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mock.query = async (f) => ({
      data: { id: "x", rev: f.includes("local_date") ? 1 : 2, local_date: date, deleted_at: null }, error: null });
    const entryId = crypto.randomUUID(), card = entry(entryId, at, [item(RICE, 100)], { rev });
    saveStore({ ...loadStore(), days: { [date]: { date, extras: [card] } } });
    await putRow(h, "log_entries", entryId, { id: entryId, local_date: date, items: [], ...(rev ? { rev } : {}) });
    const batch: RelogBatch = { opId: crypto.randomUUID(), account: h, at, tz: "UTC", sources: [], warnings: [],
      nutritionUnchecked: false, receipts: [{ date, entryId, ...(rev ? { rev } : {}), state: "done", itemIds: [],
        sourceId: "original", name: card.name, fingerprint: entryFingerprint(card) }] };
    const out = await undoRelog(batch), dels = (await allOps(h)).filter((o) => o.kind === "delete");
    expect(out.note).toBe(UNDO_CONFLICT);
    if (rev === 1) expect([batchMessage(out) !== "Undone.", dels]).toEqual([true, []]);
    else expect(dels.map((o) => ({ base_rev: o.base_rev, exact_rev: o.exact_rev })))
      .not.toContainEqual({ base_rev: 2, exact_rev: undefined });
  });

  it("persists exact revision through reopen/retry, handles stale pulls, drop races, switches, and dedupe", async () => {
    await markDeleted(h, id, { confirmed: true, expectRev: 1 });
    const ord = crypto.randomUUID();
    await markDeleted(h, ord, { confirmed: true });
    await closeAccountDb(h.userId);
    expect(await readPending(h)).toMatchObject([{ entryId: id, expectRev: 1 }, { entryId: ord }]);
    expect((await readPending(h))[1]).not.toHaveProperty("expectRev");
    mock.query = async () => ({ data: { ...row, rev: 1 }, error: null });
    await finishDelete(h, id);
    expect(await allOps(h)).toMatchObject([{ base_rev: 1, exact_rev: true }]);
    await closeAccountDb(h.userId);
    const first = (await allOps(h))[0];
    await drainOutbox(h, async () => { throw new Error("offline"); }, () => first.next_attempt_at + 1);
    await closeAccountDb(h.userId);
    const next = (await allOps(h))[0];
    expect(next).toMatchObject({ op_id: first.op_id, seq: first.seq, base_rev: 1, exact_rev: true, attempts: 1 });
    await drainOutbox(h, async (ops) => {
      expect(["exact_rev" in ops[0], ops[0].base_rev]).toEqual([false, 1]);
      return conflict(next.op_id);
    }, () => next.next_attempt_at + 1);
    expect([await allOps(h), await getRow(h, "log_entries", id), loadStore().days[date].extras?.[0]])
      .toEqual([[], expect.objectContaining({ rev: 2 }), expect.objectContaining({ id, rev: 2 })]);

    const reset = async () => {
      h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); saveStore(defaultStore());
      mock.query = async () => ({ data: row, error: null });
    };
    await reset();
    await markDeleted(h, id, { confirmed: true, expectRev: 1 });
    const a1 = gate<void>(), g1 = gate<{ data: unknown; error: null }>();
    mock.query = () => (a1.resolve(), g1.p);
    const fin1 = finishDelete(h, id);
    await a1.p;
    await pullChanges(h, 0, { fetchFn: (async () => Response.json({
      changes: [{ seq: 3, entity: "log_entries", entity_key: id, rev: 3, op: "delete", at, current: null }],
      next_cursor: 3, has_more: false })) as typeof fetch });
    expect([await getCursor(h), await getRow(h, "log_entries", id)]).toEqual([3, undefined]);
    g1.resolve({ data: row, error: null });
    await fin1;
    expect([(await getRow(h, "log_entries", id))?.rev, loadStore().days[date]?.extras?.find((c) => c.id === id)?.rev])
      .toEqual([undefined, undefined]);

    await reset();
    await enqueue(h, { ...op, exact_rev: true });
    const a2 = gate<void>(), w2 = gate<void>();
    const draining = drainOutbox(h, async (ops) => (a2.resolve(), await w2.p, conflict(ops[0].op_id)), () => Date.now() + 1000);
    await a2.p;
    await deleteOp(h, op.op_id);
    await markDeleted(h, id, { confirmed: true });
    w2.resolve();
    await draining;
    expect([await readPending(h), loadStore().days[date]?.extras?.find((c) => c.id === id)])
      .toEqual([[expect.objectContaining({ entryId: id, state: "deleted" })], undefined]);

    await reset();
    await markDeleted(h, id, { confirmed: true, expectRev: 1 });
    const a3 = gate<void>(), g3 = gate<{ data: unknown; error: null }>();
    mock.query = () => (a3.resolve(), g3.p);
    const fin3 = finishDelete(h, id);
    await a3.p;
    const other = bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    g3.resolve({ data: row, error: null });
    expect([await fin3, await getRow(other, "log_entries", id), await allOps(other), loadStore().days[date]])
      .toEqual([false, undefined, [], undefined]);

    await reset();
    const e1 = await enqueue(h, { ...op, exact_rev: true }), e2 = await enqueue(h, { ...op, exact_rev: true });
    const later = await enqueue(h, { ...op, op_id: crypto.randomUUID(), base_rev: 2 });
    expect([e2.seq, (await allOps(h)).map((o) => o.seq)]).toEqual([e1.seq, [e1.seq, later.seq]]);
    await drainOutbox(h, async (ops) => (expect(ops.map((o) => o.op_id)).toEqual([e1.op_id]), conflict(e1.op_id)), () => Date.now() + 1000);
    expect((await allOps(h)).map((o) => o.op_id)).toEqual([later.op_id]);
    await drainOutbox(h, async (ops) => (expect(ops.map((o) => o.op_id)).toEqual([later.op_id]), conflict(later.op_id, 3)),
      () => Date.now() + 1000);
    expect((await allOps(h))[0]).toMatchObject({ op_id: later.op_id, base_rev: 3, seq: later.seq });
    expect((await allOps(h))[0]).not.toHaveProperty("exact_rev");
  });
});

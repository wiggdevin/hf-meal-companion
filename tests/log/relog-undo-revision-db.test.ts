/** Audit 2026-12-08 DATA-1: re-log Undo deletes only the revision its receipt recorded on local DB. */
import "fake-indexeddb/auto";
import "@/tests/tenancy/local-only";
import { randomUUID } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, HAS_BRANCH, userClient } from "@/tests/helpers/supabase";
import { resetTestAccount } from "@/tests/helpers/account";
import { allOps, getRow, putRow } from "@/lib/sync/idb";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { readServerEntry } from "@/lib/log/delete-entry";
import { readPending } from "@/lib/log/pending";
import { drainOutbox } from "@/lib/sync/outbox";
import { UNDO_CONFLICT, batchMessage, entryFingerprint, undoRelog, type RelogBatch } from "@/lib/log/relog-batch";
import { entry, item } from "@/tests/log/fast/relog-fixtures";
import type { AccountHandle } from "@/lib/device/account";
import type { OpResult, SyncOp } from "@/lib/sync/types";

let session: SupabaseClient;
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => session }));
const created: string[] = [];
afterAll(async () => { for (const id of created.splice(0)) await adminClient().auth.admin.deleteUser(id); });
const DATE = "2026-12-08", AT = `${DATE}T12:00:00Z`;
type Fx = { account: AccountHandle; id: string; batch: RelogBatch; apply: (op: SyncOp) => Promise<OpResult>; edit: () => Promise<void> };

async function relogged(): Promise<Fx> {
  const admin = adminClient(), email = `relog-undo-${randomUUID()}@example.test`, password = randomUUID();
  const made = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (made.error || !made.data.user) throw made.error ?? new Error("could not create a test user");
  const userId = made.data.user.id;
  created.push(userId);
  session = await userClient({ id: userId, email, password });
  globalThis.indexedDB = new IDBFactory();
  const account = await resetTestAccount(userId);
  const food = await admin.from("user_foods").insert({ user_id: userId, name: "Test rice", kind: "custom",
    per_100g: { energy_kcal: 200 } }).select("id").single();
  expect(food.error).toBeNull();
  const ref = await admin.rpc("get_or_create_food_ref", { p_user_id: userId, p_kind: "user",
    p_user_food_id: food.data!.id, p_catalog_food_id: null });
  expect(ref.error).toBeNull();
  const line = item(ref.data as string, 100), id = randomUUID();
  const payload = { id, local_date: DATE, eaten_at: AT, tz: "UTC", slot: "meal-1", method: "search",
    items: [{ id: line.id, seq: 1, food_ref_id: ref.data, grams: 100, qty: 100, unit: "g" }] };
  const apply = async (op: SyncOp) => {
    const res = await session.rpc("apply_sync_op", { p_user_id: userId, p_op: op });
    expect(res.error).toBeNull();
    return res.data as OpResult;
  };
  const create: SyncOp = { op_id: randomUUID(), entity: "log_entries", entity_id: id,
    kind: "create", base_rev: null, payload, client_ts: AT };
  expect(await apply(create)).toMatchObject({ status: "applied", rev: 1 });
  const card = entry(id, AT, [line]);
  saveStore({ ...loadStore(), days: { [DATE]: { date: DATE, extras: [card] } } });
  await putRow(account, "log_entries", id, { ...payload, rev: 1 });
  const batch: RelogBatch = { opId: randomUUID(), account, at: AT, tz: "UTC", sources: [], warnings: [], nutritionUnchecked: false,
    receipts: [{ date: DATE, entryId: id, rev: 1, state: "done", itemIds: [line.id],
      sourceId: "source", name: card.name, fingerprint: entryFingerprint(card) }] };
  const edit = async () => {
    expect(await apply({ ...create, op_id: randomUUID(), kind: "update", base_rev: 1,
      payload: { ...payload, note: "second device edit" } })).toMatchObject({ status: "applied", rev: 2 });
  };
  return { account, id, batch, apply, edit };
}
const drain = (f: Fx) => drainOutbox(f.account, async (ops) => ({
  server_time: new Date().toISOString(), results: await Promise.all(ops.map(f.apply)),
}));
const live = async (id: string) => {
  const r = await session.from("log_entries").select("id, note, rev").eq("id", id).is("deleted_at", null);
  expect(r.error).toBeNull();
  return r.data;
};

describe.skipIf(!HAS_BRANCH)("re-log Undo deletes only the revision it created", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("refuses concurrent edits before or after queueing Undo, and deletes when unchanged", async () => {
    const f1 = await relogged();
    const o1 = await undoRelog(f1.batch, { serverEntry: async (h, entryId) => {
      const checked = await readServerEntry(h, entryId);
      expect(checked).toEqual({ rev: 1, date: DATE });
      await f1.edit();
      return checked;
    } });
    expect([o1.note, o1.receipts[0].undone, batchMessage(o1) !== "Undone."]).toEqual([UNDO_CONFLICT, undefined, true]);
    expect([(await allOps(f1.account)).filter((op) => op.kind === "delete"), await readPending(f1.account)]).toEqual([[], []]);
    expect([getDay(DATE)?.extras?.find((e) => e.id === f1.id), await getRow(f1.account, "log_entries", f1.id)])
      .toEqual([expect.objectContaining({ note: "second device edit", rev: 2 }), expect.objectContaining({ rev: 2 })]);
    await drain(f1);
    expect(await live(f1.id)).toMatchObject([{ id: f1.id, note: "second device edit", rev: 2 }]);

    const f2 = await relogged();
    expect([batchMessage(await undoRelog(f2.batch)), await allOps(f2.account)])
      .toEqual(["Undone.", [expect.objectContaining({ kind: "delete", base_rev: 1 })]]);
    await f2.edit();
    await drain(f2);
    expect([await allOps(f2.account), await live(f2.id), getDay(DATE)?.extras?.find((e) => e.id === f2.id),
      await getRow(f2.account, "log_entries", f2.id)])
      .toEqual([[], [expect.objectContaining({ id: f2.id, note: "second device edit", rev: 2 })],
        expect.objectContaining({ note: "second device edit", rev: 2 }), expect.objectContaining({ rev: 2 })]);

    const clean = await relogged();
    expect(batchMessage(await undoRelog(clean.batch))).toBe("Undone.");
    await drain(clean);
    expect([await allOps(clean.account), await live(clean.id), getDay(DATE)?.extras?.find((e) => e.id === clean.id)])
      .toEqual([[], [], undefined]);
  });
});

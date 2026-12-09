/**
 * Re-log Undo deletes only the revision its receipt recorded (audit 2026-12-08 DATA-1).
 *
 * A re-logged entry is at rev 1. Another device edits it to rev 2 between Undo's check and the
 * delete. Undo used to queue the delete at whatever revision the server held by then (rev 2), say
 * "Undone." and delete the other device's edit. Now the delete is a compare-and-swap on rev 1
 * through `apply_sync_op`'s own revision check: on a mismatch nothing is deleted, Undo says so,
 * and the card comes back with the other device's edit.
 *
 * Runs against the local database with throwaway users of its own.
 */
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
import {
  UNDO_CONFLICT, batchMessage, entryFingerprint, undoRelog, type RelogBatch,
} from "@/lib/log/relog-batch";
import { entry, item } from "@/tests/log/fast/relog-fixtures";
import type { AccountHandle } from "@/lib/device/account";
import type { OpResult, SyncOp } from "@/lib/sync/types";

let session: SupabaseClient;
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => session }));

const created: string[] = [];
afterAll(async () => {
  for (const id of created.splice(0)) await adminClient().auth.admin.deleteUser(id);
});

const DATE = "2026-12-08";
const AT = `${DATE}T12:00:00Z`;

type Fixture = {
  account: AccountHandle; id: string; batch: RelogBatch; payload: Record<string, unknown>;
  apply: (op: SyncOp) => Promise<OpResult>; otherDeviceEdit: () => Promise<void>;
};

/** A fresh account with one re-logged entry at rev 1, its card on Today and its mirror row. */
async function relogged(): Promise<Fixture> {
  const admin = adminClient();
  const email = `relog-undo-${randomUUID()}@example.test`;
  const password = randomUUID();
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
  const line = item(ref.data as string, 100);
  const id = randomUUID();
  const payload = { id, local_date: DATE, eaten_at: AT, tz: "UTC", slot: "meal-1", method: "search",
    items: [{ id: line.id, seq: 1, food_ref_id: ref.data, grams: 100, qty: 100, unit: "g" }] };
  const apply = async (op: SyncOp) => {
    const result = await session.rpc("apply_sync_op", { p_user_id: userId, p_op: op });
    expect(result.error).toBeNull();
    return result.data as OpResult;
  };
  const create: SyncOp = { op_id: randomUUID(), entity: "log_entries", entity_id: id, kind: "create",
    base_rev: null, payload, client_ts: AT };
  expect(await apply(create)).toMatchObject({ status: "applied", rev: 1 });

  const card = entry(id, AT, [line]);
  saveStore({ ...loadStore(), days: { [DATE]: { date: DATE, extras: [card] } } });
  await putRow(account, "log_entries", id, { ...payload, rev: 1 });
  const batch: RelogBatch = { opId: randomUUID(), account, at: AT, tz: "UTC", sources: [], warnings: [],
    nutritionUnchecked: false, receipts: [{ date: DATE, entryId: id, rev: 1, state: "done", itemIds: [line.id],
      sourceId: "source", name: card.name, fingerprint: entryFingerprint(card) }] };
  const otherDeviceEdit = async () => {
    expect(await apply({ ...create, op_id: randomUUID(), kind: "update", base_rev: 1,
      payload: { ...payload, note: "second device edit" } })).toMatchObject({ status: "applied", rev: 2 });
  };
  return { account, id, batch, payload, apply, otherDeviceEdit };
}

async function drain(f: Fixture) {
  await drainOutbox(f.account, async (ops) => ({
    server_time: new Date().toISOString(), results: await Promise.all(ops.map(f.apply)),
  }));
}

async function liveRow(id: string) {
  const live = await session.from("log_entries").select("id, note, rev").eq("id", id).is("deleted_at", null);
  expect(live.error).toBeNull();
  return live.data;
}

describe.skipIf(!HAS_BRANCH)("re-log Undo deletes only the revision it created", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("an edit from another device just before the delete: nothing deleted, a conflict, the card refreshed", async () => {
    const f = await relogged();
    const out = await undoRelog(f.batch, { serverEntry: async (h, entryId) => {
      const checked = await readServerEntry(h, entryId);
      expect(checked).toEqual({ rev: 1, date: DATE });
      await f.otherDeviceEdit();
      return checked;
    } });

    expect(out.note).toBe(UNDO_CONFLICT);
    expect(batchMessage(out)).not.toBe("Undone.");
    expect(out.receipts[0].undone).toBeUndefined();
    expect((await allOps(f.account)).filter((op) => op.kind === "delete")).toEqual([]);
    expect(await readPending(f.account)).toEqual([]);
    // The card is back, showing the other device's edit, and the mirror holds rev 2.
    expect(getDay(DATE)?.extras?.find((e) => e.id === f.id)).toMatchObject({ note: "second device edit", rev: 2 });
    expect(await getRow(f.account, "log_entries", f.id)).toMatchObject({ rev: 2 });

    await drain(f);
    expect(await liveRow(f.id)).toMatchObject([{ id: f.id, note: "second device edit", rev: 2 }]);
  });

  it("an edit from another device after the delete is queued: the delete is refused, not re-aimed", async () => {
    const f = await relogged();
    const out = await undoRelog(f.batch);
    expect(batchMessage(out)).toBe("Undone.");
    expect(await allOps(f.account)).toMatchObject([{ kind: "delete", base_rev: 1 }]);

    await f.otherDeviceEdit();
    await drain(f);

    expect(await allOps(f.account)).toEqual([]);
    expect(await liveRow(f.id)).toMatchObject([{ id: f.id, note: "second device edit", rev: 2 }]);
    expect(getDay(DATE)?.extras?.find((e) => e.id === f.id)).toMatchObject({ note: "second device edit", rev: 2 });
    expect(await getRow(f.account, "log_entries", f.id)).toMatchObject({ rev: 2 });
  });

  it("no edit from another device: Undo deletes the entry", async () => {
    const f = await relogged();
    const out = await undoRelog(f.batch);
    expect(batchMessage(out)).toBe("Undone.");
    await drain(f);
    expect(await allOps(f.account)).toEqual([]);
    expect(await liveRow(f.id)).toEqual([]);
    expect(getDay(DATE)?.extras?.find((e) => e.id === f.id)).toBeUndefined();
  });
});

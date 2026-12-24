// @vitest-environment jsdom
/** A meal logged without signal takes a note and a new time before it syncs, and the account gets both. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { buildCommitRequest } from "@/lib/log-client";
import { commitLogEntry } from "@/lib/log-commit-client";
import { saveExtraNote } from "@/lib/log-note-client";
import { saveExtraTime } from "@/lib/log-time-client";
import { forgetLoggedEntry } from "@/lib/log/delete-entry";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { allOps } from "@/lib/sync/idb";
import { drainOutbox } from "@/lib/sync/outbox";
import { resetTestAccount } from "@/tests/helpers/account";

type Row = Record<string, unknown>;
const server = vi.hoisted(() => ({ online: false, rows: new Map<string, Record<string, unknown>>() }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  from: () => ({ select: () => ({ eq: (_c: string, id: string) => ({ maybeSingle: async () =>
    server.online ? { data: server.rows.get(id) ?? null, error: null } : { data: null, error: { message: "offline" } } }) }) }),
  rpc: async () => ({ data: null, error: { message: "n/a" } }),
}) }));

const DATE = "2026-11-02", ID = "11111111-aaaa-4aaa-8aaa-111111111111", ITEM = "22222222-aaaa-4aaa-8aaa-222222222222";
const REF = "33333333-aaaa-4aaa-8aaa-333333333333", MACROS = { kcal: 265, protein: 9, carbs: 49, fat: 3 };
const offline = vi.fn(async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
const log = (more: Row = {}, fetchImpl = offline) => commitLogEntry({ ...buildCommitRequest({ entryId: ID, eatenAt: new Date(`${DATE}T17:00:00.000Z`), tz: "UTC", slot: "meal-2",
  items: [{ id: ITEM, foodRefId: REF, revision: { revision_id: 910 }, grams: 100, qty: 100, unit: "g" }] } as never), ...more }, {
  fetchImpl, optimistic: { date: DATE, entry: { id: ID, foodId: "catalog:7", at: `${DATE}T17:00:00.000Z`, name: "Bread", qty: 1, grams: 100,
    portionLabel: "100 g", macros: MACROS, items: [{ id: ITEM, seq: 0, food_ref_id: REF, foodId: "catalog:7", name: "Bread", qty: 100, unit: "g",
      grams: 100, snapshot: {}, portionLabel: "100 g", macros: MACROS }] } } });
/** Answers as apply_sync_op does: an edit applies only to the revision it was made on, and the server writes the snapshots. */
const send = async (ops: Row[]) => ({ server_time: "", results: ops.map((op) => {
  const [op_id, id] = [String(op.op_id), String(op.entity_id)], held = server.rows.get(id), rev = Number(held?.rev ?? 0) + 1;
  if ((op.base_rev ?? 0) !== rev - 1) return { op_id, status: "conflict", entity: "log_entries", current_rev: held?.rev, current: held };
  const payload = op.payload as Row;
  server.rows.set(id, { ...payload, id, rev, deleted_at: null, items: (payload.items as Row[]).map((i) => ({ ...i, snapshot: { "1008": { amount: 265 } } })) });
  return { op_id, status: "applied", rev, seq: rev };
}) }) as never;
const extra = () => getDay(DATE)?.extras?.[0];

let h: AccountHandle;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory(); localStorage.clear(); saveStore({ ...loadStore(), days: {} });
  h = await resetTestAccount(); server.online = false; server.rows.clear();
});

it("keeps a note and a new time behind the meal, and the account gets all three", async () => {
  expect((await log()).status).toBe("queued");
  await saveExtraNote(DATE, ID, "felt good");
  await saveExtraTime(DATE, ID, "13:30");
  const moved = extra()!.at;
  expect([extra()?.note, moved === `${DATE}T17:00:00.000Z`]).toEqual(["felt good", false]);
  expect((await allOps(h)).map((op) => [op.kind, op.base_rev])).toEqual([["create", null], ["update", 1], ["update", 2]]);
  server.online = true;
  for (let i = 0; i < 4; i += 1) await drainOutbox(h, send);
  expect(await allOps(h)).toEqual([]);
  expect(server.rows.get(ID)).toMatchObject({ rev: 3, note: "felt good", eaten_at: moved, items: [{ id: ITEM, food_ref_id: REF, grams: 100 }] });
  expect([getDay(DATE)?.extras?.length, extra()?.note, extra()?.at]).toEqual([1, "felt good", moved]);
});
it("leaves nothing behind when the edited meal is removed before it syncs", async () => {
  await log();
  await saveExtraNote(DATE, ID, "felt good");
  await forgetLoggedEntry(DATE, ID, h);
  server.online = true;
  for (let i = 0; i < 4; i += 1) await drainOutbox(h, send);
  expect([getDay(DATE)?.extras ?? [], [...server.rows.values()].filter((r) => !r.deleted_at)]).toEqual([[], []]);
});
it.each(["note", "time"])("does not bring back a meal that the server refuses while its %s is saved", async (kind) => {
  let answer = (): void => {};
  const refuse = vi.fn(() => new Promise<Response>((resolve) => {
    answer = () => resolve(new Response(JSON.stringify({ status: "stale_revision", food_ref_id: REF, revision_id: 910 }), { status: 409, headers: { "content-type": "application/json" } }));
  }));
  const saving = log({}, refuse as unknown as typeof fetch);
  await vi.waitFor(() => expect(refuse).toHaveBeenCalled());
  const edit = (kind === "note" ? saveExtraNote(DATE, ID, "felt good") : saveExtraTime(DATE, ID, "13:30")).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 20));
  answer();
  expect((await saving).status).toBe("stale_revision");
  await edit;
  expect([await allOps(h), getDay(DATE)?.extras ?? []]).toEqual([[], []]);
});
it("still refuses to edit a scanned label whose food has no id yet", async () => {
  await log({ save_label_as_food: true });
  await expect(saveExtraNote(DATE, ID, "felt good")).rejects.toThrow("not ready");
  await expect(saveExtraTime(DATE, ID, "13:30")).rejects.toThrow("not ready");
});

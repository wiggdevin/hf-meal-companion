// @vitest-environment jsdom
/** Same as yesterday, tapped without signal after its first copy was removed, reaches the account. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { forgetLoggedEntry, isDeleted } from "@/lib/log/delete-entry";
import { opIdFor } from "@/lib/log/op-id";
import { sameAsYesterdayKey } from "@/lib/log/quick-relog";
import { batchMessage, planRelog, runRelog } from "@/lib/log/relog-batch";
import { getDay, loadStore, removeExtra, saveStore, upsertExtra } from "@/lib/store";
import { allOps, getRow, putRow } from "@/lib/sync/idb";
import { drainOutbox } from "@/lib/sync/outbox";
import type { LoggedFood } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";

type Row = Record<string, unknown>;
const server = vi.hoisted(() => ({ online: true, rows: new Map<string, Record<string, unknown>>(), seen: new Set<string>() }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  from: () => ({ select: () => ({ eq: (_c: string, id: string) => ({ maybeSingle: async () =>
    server.online ? { data: server.rows.get(id) ?? null, error: null } : { data: null, error: { message: "offline" } } }) }) }),
  rpc: async () => ({ data: null, error: { message: "n/a" } }),
}) }));

const TODAY = "2026-11-03", AT = new Date("2026-11-03T12:00:00.000Z"), MACROS = { kcal: 265, protein: 9, carbs: 49, fat: 3 };
const YESTERDAYS: LoggedFood = {
  id: "11111111-aaaa-4aaa-8aaa-111111111111", foodId: "catalog:7", name: "Bread", portionLabel: "100 g", qty: 100, grams: 100, rev: 1,
  slot: "meal-1", macros: MACROS, at: "2026-11-02T12:00:00.000Z",
  items: [{ id: "22222222-aaaa-4aaa-8aaa-222222222222", seq: 1, food_ref_id: "33333333-aaaa-4aaa-8aaa-333333333333", foodId: "catalog:7",
    name: "Bread", qty: 100, unit: "g", grams: 100, snapshot: {}, portionLabel: "100 g", macros: MACROS }],
};
const store = (req: Row) => {
  const row = { ...req, id: req.entry_id ?? req.id, rev: 1, deleted_at: null, items: (req.items as Row[]).map((i) => ({ ...i, snapshot: {} })) };
  server.rows.set(String(row.id), row);
  return row;
};
/** Answers as apply_sync_op does: a known op id is a duplicate, a deleted entry stays deleted. */
const send = async (ops: Row[]) => ({ server_time: "", results: ops.map((op) => {
  const [op_id, id] = [String(op.op_id), String(op.entity_id)], held = server.rows.get(id);
  if (server.seen.has(op_id)) return { op_id, status: "duplicate", rev: 0, seq: 0 };
  if (held?.deleted_at) return { op_id, status: "deleted", entity: "log_entries", deleted_at: held.deleted_at };
  server.seen.add(op_id);
  if (op.kind === "delete") server.rows.set(id, { ...held, rev: 2, deleted_at: AT.toISOString() }); else store(op.payload as Row);
  return { op_id, status: "applied", rev: op.kind === "delete" ? 2 : 1, seq: 1 };
}) }) as never;

const tap = async () => runRelog(await planRelog([YESTERDAYS], { at: AT, tz: "UTC", slot: "meal-1", durableKey: sameAsYesterdayKey(TODAY, "meal-1") }));
const live = () => [...server.rows.values()].filter((r) => !r.deleted_at).map((r) => r.id);
let h: AccountHandle;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory(); localStorage.clear(); saveStore({ ...loadStore(), days: {} });
  h = await resetTestAccount(); server.online = true; server.rows.clear(); server.seen.clear();
  vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (!server.online) throw new TypeError("Failed to fetch");
    const req = JSON.parse(String(init?.body)) as Row, row = store(req);
    server.seen.add(opIdFor(String(req.entry_id), undefined));
    return new Response(JSON.stringify({ status: "ok", entry_id: req.entry_id, rev: 1, items: row.items, totals: {} }),
      { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => vi.unstubAllGlobals());

it("reaches the account under a new id", async () => {
  upsertExtra("2026-11-02", YESTERDAYS);
  const first = (await tap()).receipts[0].entryId;
  await forgetLoggedEntry(TODAY, first);
  await drainOutbox(h, send);
  expect([getDay(TODAY)?.extras, await isDeleted(h, first)]).toEqual([[], false]);

  server.online = false;
  const second = await tap();
  expect([batchMessage(second), second.receipts[0].entryId === first]).toEqual(["Logged.", false]);
  server.online = true;
  await drainOutbox(h, send);
  expect(live()).toEqual([second.receipts[0].entryId]);
  expect(getDay(TODAY)?.extras).toHaveLength(1);
});

it("logs a new copy while the delete of the first one still waits to be sent and a pull has put it back", async () => {
  upsertExtra("2026-11-02", YESTERDAYS);
  const first = (await tap()).receipts[0].entryId, card = getDay(TODAY)!.extras!.find((e) => e.id === first)!;
  await forgetLoggedEntry(TODAY, first);
  expect((await allOps(h)).map((op) => op.kind)).toEqual(["delete"]);
  await putRow(h, "log_entries", first, server.rows.get(first)!); upsertExtra(TODAY, card);
  const second = await tap();
  await drainOutbox(h, send);
  expect([batchMessage(second), live()]).toEqual(["Logged.", [second.receipts[0].entryId]]);
  expect(second.receipts[0].entryId).not.toBe(first);
});

it("logs once when the phone could store neither the card nor the row", async () => {
  upsertExtra("2026-11-02", YESTERDAYS); vi.spyOn(console, "warn").mockImplementation(() => {});
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
  const [first] = (await tap()).receipts;
  put.mockRestore(); removeExtra(TODAY, first.entryId);
  expect(await getRow(h, "log_entries", first.entryId)).toBeUndefined();
  const [again] = (await tap()).receipts;
  await drainOutbox(h, send);
  expect([again.entryId, live()]).toEqual([first.entryId, [first.entryId]]);
});

it.each([["with", true], ["without", false]])("logs once when the phone lost the card and it was tapped %s signal", async (_name, online) => {
  upsertExtra("2026-11-02", YESTERDAYS); server.online = online;
  const [first] = (await tap()).receipts;
  removeExtra(TODAY, first.entryId); // full storage: the card was never written
  const [again] = (await tap()).receipts;
  server.online = true; await drainOutbox(h, send);
  expect([again.entryId, live()]).toEqual([first.entryId, [first.entryId]]);
});

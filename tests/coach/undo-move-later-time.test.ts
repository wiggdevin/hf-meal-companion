// @vitest-environment jsdom
/** Undo of a coach move puts the old time back only while the meal still has the time that the coach set. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import { applyMoveEntry, undoMoveEntry } from "@/lib/coach/apply-entries";
import type { AccountHandle } from "@/lib/device/account";
import { saveExtraTime } from "@/lib/log-time-client";
import { getDay, loadStore, saveStore, updateExtra, upsertExtra } from "@/lib/store";
import { allOps, deleteOp, getRow, putRow } from "@/lib/sync/idb";
import { movedFields, rebaseLogNote } from "@/lib/sync/log-entry-ops";
import { resetTestAccount } from "@/tests/helpers/account";

vi.mock("@/lib/supabase/client", () => ({ browserClient: () => { throw new Error("offline"); } }));
const DATE = "2026-11-02", ID = "11111111-aaaa-4aaa-8aaa-111111111111", NOON = `${DATE}T12:00:00.000Z`;
const ITEM = { id: "22222222-aaaa-4aaa-8aaa-222222222222", seq: 0, food_ref_id: "33333333-aaaa-4aaa-8aaa-333333333333", grams: 100, qty: 100, unit: "g", snapshot: {} };
const move = async () => {
  const result = await applyMoveEntry({ kind: "move_entry", entryId: ID, at: "13:30", what: "Bread", actionId: "a", flagged: [] } as never, { tz: "UTC" });
  if (result.status !== "applied" || result.token.kind !== "move_entry") throw new Error("not moved");
  return result.token;
};
const at = () => new Date(getDay(DATE)!.extras![0].at).toISOString();
const sent = async () => (await allOps(h)).map((op) => new Date(String(op.payload.eaten_at)).toISOString());

let h: AccountHandle;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory(); localStorage.clear(); saveStore({ ...loadStore(), days: {} });
  h = await resetTestAccount();
  await putRow(h, "log_entries", ID, { id: ID, local_date: DATE, slot: "meal-2", eaten_at: NOON, tz: "UTC", method: "search", note: null, rev: 1, deleted_at: null, items: [ITEM] });
  upsertExtra(DATE, { id: ID, foodId: "catalog:7", name: "Bread", slot: "meal-2", portionLabel: "100 g", qty: 1, grams: 100, at: NOON, rev: 1,
    macros: { kcal: 265, protein: 9, carbs: 49, fat: 3 } });
});

it("leaves a time that the person set after the move", async () => {
  const token = await move();
  await saveExtraTime(DATE, ID, "18:45");
  const [later, ops] = [at(), await sent()];
  await expect(undoMoveEntry(token)).rejects.toThrow("another time since");
  expect([at(), await sent()]).toEqual([later, ops]);
});
it("puts the old time back when nothing else changed, also after a sync wrote the time in its own form", async () => {
  const token = await move();
  expect(at()).toBe(`${DATE}T13:30:00.000Z`);
  updateExtra(DATE, ID, { at: `${DATE}T13:30:00+00:00` });
  await undoMoveEntry(token);
  expect([at(), (await sent()).at(-1)]).toEqual([NOON, NOON]);
});
it("still undoes a move from before the receipt kept the new time", async () => {
  const { movedTo: _, ...old } = await move();
  await undoMoveEntry(old);
  expect(at()).toBe(NOON);
});
it("leaves a later time that sync brought to the phone's row but not yet to the card (LOG-17)", async () => {
  const token = await move();
  for (const op of await allOps(h)) await deleteOp(h, op.op_id);
  await putRow(h, "log_entries", ID, { ...(await getRow(h, "log_entries", ID) as object), eaten_at: `${DATE}T18:00:00+00:00`, rev: 3 });
  await expect(undoMoveEntry(token)).rejects.toThrow("another time since");
  expect(await allOps(h)).toEqual([]);
});
it("keeps the time another phone set when the queued undo conflicts with it (LOG-17)", async () => {
  const token = await move();
  for (const op of await allOps(h)) await deleteOp(h, op.op_id);
  await undoMoveEntry(token);
  const [op] = await allOps(h);
  const current = { ...(await getRow(h, "log_entries", ID) as object), eaten_at: `${DATE}T18:00:00.000Z`, rev: 3 };
  // Their write reached the server before this Undo was tapped, but this phone had not read it.
  await rebaseLogNote(h, op, { op_id: op.op_id, status: "conflict", current, current_rev: 3, at: `${DATE}T00:00:00.000Z` } as never);
  expect(await sent()).toEqual([`${DATE}T18:00:00.000Z`]);
});
it("still sends a move the person made before the coach's move and its undo (LOG-17)", () => {
  const at = (time: string) => `${DATE}T${time}:00.000Z`;
  const step = (from: string, to: string, tap: string, undo?: true) => ({ payload: { eaten_at: at(to) }, base_fields: { eaten_at: at(from) }, client_ts: at(tap), ...(undo ? { undo } : {}) });
  const ops = [step("12:00", "13:00", "20:00"), step("13:00", "14:00", "20:01"), step("14:00", "13:00", "20:02", true)];
  expect(movedFields(ops, { eaten_at: at("18:00") }, at("19:00")).fields).toEqual({ eaten_at: at("13:00") });
});
it("does not treat a move made after a queued undo as an undo when the pair conflicts twice", async () => {
  const token = await move();
  for (const op of await allOps(h)) await deleteOp(h, op.op_id);
  await undoMoveEntry(token);
  await saveExtraTime(DATE, ID, "16:15");
  const mine = at();
  const conflict = async (rev: number, hour: number) => {
    const row = { ...(await getRow(h, "log_entries", ID) as object), eaten_at: `${DATE}T${hour}:00:00+00:00`, rev };
    const [op] = await allOps(h);
    await rebaseLogNote(h, op, { op_id: op.op_id, status: "conflict", entity: "log_entries", current: row, current_rev: rev, at: "2020-01-01T00:00:00.000Z" });
  };
  await conflict(3, 18); await conflict(4, 19);
  expect(await sent()).toEqual([mine]);
});
it("keeps the person's move through two conflicts when a coach move and its undo are folded onto it", async () => {
  await saveExtraTime(DATE, ID, "16:15");
  const mine = at();
  await undoMoveEntry(await move());
  const conflict = async (rev: number, hour: number) => {
    const row = { ...(await getRow(h, "log_entries", ID) as object), eaten_at: `${DATE}T${hour}:00:00+00:00`, rev };
    const [op] = await allOps(h);
    await rebaseLogNote(h, op, { op_id: op.op_id, status: "conflict", entity: "log_entries", current: row, current_rev: rev, at: "2020-01-01T00:00:00.000Z" });
  };
  await conflict(3, 18); await conflict(4, 19);
  expect(await sent()).toEqual([mine]);
});

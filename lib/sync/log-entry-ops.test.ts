import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleLogEntryResult, MAX_UPDATE_REBASES, movedFields } from "./log-entry-ops";
import { allOps, getRow, putOp, type OutboxOp } from "./idb";
import { PARK_MS } from "./settings";
import type { OpResult } from "./types";
import type { AccountHandle } from "@/lib/device/account";
import { freshAccount } from "@/tests/helpers/coloc-sync-harness";

let h: AccountHandle;
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) }));
const [ENTRY_ID, ITEM_ID, FOOD_REF, OP_ID] = ["1", "2", "3", "4"].map((c) =>
  `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`);
const [D, t] = ["2026-11-02", (hm: string, suffix = ".000Z") => `2026-11-02T${hm}:00${suffix}`];
const [BEFORE, MOVED, LATER] = [t("17:00"), t("13:30"), t("19:00")];
const item = (grams: number) => ({ id: ITEM_ID, food_ref_id: FOOD_REF, seq: 1, grams, qty: 1, unit: "portion",
  snapshot: { iron: { amount: 2 } } });
const SERVER = { id: ENTRY_ID, rev: 2, note: null, items: [item(400)], eaten_at: BEFORE,
  tz: "UTC", local_date: D, slot: "meal-2", method: "search" };
const noteOp = (over: Partial<OutboxOp> = {}): OutboxOp => ({
  op_id: OP_ID, entity: "log_entries", entity_id: ENTRY_ID, kind: "update", base_rev: 1, seq: 1,
  error_attempts: 0, next_attempt_at: 0, client_ts: t("17:05"),
  payload: { id: ENTRY_ID, rev: 1, note: "felt fine", items: [item(90)], eaten_at: BEFORE,
    tz: "UTC", local_date: D, slot: "meal-2", method: "search" }, ...over,
} as OutboxOp);
const moveOp = (over: Partial<OutboxOp> = {}) => noteOp({
  payload: { ...noteOp().payload, note: null, eaten_at: MOVED },
  base_fields: { eaten_at: BEFORE, local_date: D, tz: "UTC" }, note_base: null, ...over,
});
const conflict = { op_id: OP_ID, status: "conflict", entity: "log_entries", current_rev: 2, current: SERVER } as OpResult;
const serverWith = (over: Record<string, unknown>) => ({ ...conflict, current: { ...SERVER, ...over } }) as OpResult;
const leftOps = async () => (await allOps(h)).filter((o) => o.entity_id === ENTRY_ID);
const refuse = async (op: OutboxOp, res: OpResult = conflict) => {
  await putOp(h, op); return { handled: await handleLogEntryResult(h, res, op), left: await leftOps() };
};
beforeEach(async () => { h = await freshAccount(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
describe("a note the server refused", () => {
  it("re-aims at the server rev with her note and the server's items", async () => {
    const { handled, left: [left] } = await refuse(noteOp());
    expect([handled, left.base_rev, left.payload.note, left.payload.items]).toEqual([true, 2, "felt fine", SERVER.items]);
    expect(await getRow(h, "log_entries", ENTRY_ID)).toMatchObject({ rev: 2, items: SERVER.items });
  });
  it("parks rather than deletes once refused too often", async () => {
    const { handled, left: [left] } = await refuse(noteOp({ error_attempts: MAX_UPDATE_REBASES - 1 }));
    expect([handled, left.payload.note, left.next_attempt_at >= Date.now() + PARK_MS - 1_000]).toEqual([true, "felt fine", true]);
  });
  it.each<[string, OutboxOp, string, string | null]>([
    ["keeps her rewrite instead of joining old text",
      noteOp({ note_base: "felt fine", payload: { ...noteOp().payload, note: "felt fine, then good" } }),
      "felt fine", "felt fine, then good"],
    ["keeps her clear instead of bringing the old note back",
      noteOp({ note_base: "felt fine", payload: { ...noteOp().payload, note: null } }), "felt fine", null],
    ["keeps both when the other device changed the note too", noteOp({ note_base: null }), "a bit heavy", "a bit heavy\nfelt fine"],
  ])("%s", async (_n, op, remoteNote, exp) => {
    expect((await refuse(op, serverWith({ note: remoteNote }))).left[0].payload.note).toBe(exp);
  });
  it("re-aims on the server's note so a second refusal adds nothing", async () => {
    const { left: [once] } = await refuse(noteOp({ note_base: null }), serverWith({ note: "a bit heavy" }));
    expect(once.note_base).toBe("a bit heavy");
    await handleLogEntryResult(h, { ...serverWith({ rev: 3, note: "a bit heavy" }), current_rev: 3 } as OpResult, once);
    const [twice] = await leftOps(); expect([twice.payload.note, twice.base_rev]).toEqual(["a bit heavy\nfelt fine", 3]);
  });
});
describe("a coach move the server refused", () => {
  it("keeps the new time on the server's row instead of reading the move as a note", async () => {
    const op = moveOp(); const { handled, left: [left] } = await refuse(op);
    expect([handled, left.base_rev, left.base_fields, left.field_stamps])
      .toEqual([true, 2, { eaten_at: BEFORE, local_date: D, tz: "UTC" }, { eaten_at: op.client_ts }]);
    expect(left.payload).toMatchObject({ eaten_at: MOVED, items: SERVER.items, note: null });
  });
  it("lets the other device's move stand when the row lacks a timestamp", async () => {
    expect((await refuse(moveOp(), serverWith({ eaten_at: LATER }))).left[0].payload.eaten_at).toBe(LATER);
  });
  it("lets a later move on the other device stand", async () => {
    const { left: [left] } = await refuse(moveOp(), serverWith({ eaten_at: LATER, updated_at: t("18:00") }));
    expect([left.payload.eaten_at, left.base_fields]).toEqual([LATER, undefined]);
  });
  it("keeps a move queued behind a refused note, with the note", async () => {
    await putOp(h, moveOp({ op_id: "55555555-5555-4555-8555-555555555555", seq: 2,
      payload: { ...noteOp().payload, note: "felt fine", eaten_at: MOVED }, client_ts: t("17:06"), note_base: "felt fine" }));
    const { left } = await refuse(noteOp());
    expect([left.length, left[0].payload]).toEqual([1, expect.objectContaining({ eaten_at: MOVED, note: "felt fine" })]);
  });
  const mv = (payload: Record<string, unknown>, base_fields: Record<string, unknown>, client_ts: string,
    field_stamps?: Record<string, string>) => ({ payload, base_fields, client_ts, ...(field_stamps ? { field_stamps } : {}) });
  it.each<[string, ReturnType<typeof mv>[], Record<string, unknown>, string, Record<string, unknown>]>([
    ["judges a run of moves whole: a move and its Undo cancel out",
      [mv({ eaten_at: MOVED }, { eaten_at: BEFORE }, t("17:05", "Z")), mv({ eaten_at: BEFORE }, { eaten_at: MOVED }, t("17:06", "Z"))],
      { updated_at: t("17:10", "Z") }, t("17:10", "Z"), {}],
    ["dates the move by its own time, not a note folded after it",
      [mv({ eaten_at: MOVED }, { eaten_at: BEFORE }, t("17:10", "Z"), { eaten_at: t("17:05", "Z") })],
      { eaten_at: LATER }, t("17:08", "Z"), {}],
    ["compares instants, not spellings, and moves time, date and zone together",
      [mv({ eaten_at: MOVED, local_date: D, tz: "UTC" }, { eaten_at: BEFORE, local_date: D, tz: "UTC" }, t("17:05"))],
      { eaten_at: t("17:00", "+00:00") }, t("17:09", ".000999+00:00"), { eaten_at: MOVED, local_date: D, tz: "UTC" }],
  ])("%s", (_n, ops, remoteOver, updatedAt, expected) => {
    expect(movedFields(ops, { ...SERVER, ...remoteOver }, updatedAt).fields).toEqual(expected);
    if (remoteOver.eaten_at === t("17:00", "+00:00")) {
      expect(movedFields(ops, { ...SERVER, local_date: "2026-11-03" }, t("17:04")).fields)
        .toMatchObject({ eaten_at: MOVED, local_date: D });
    }
  });
});

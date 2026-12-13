// @vitest-environment jsdom
/**
 * Undo of a logged meal, against a note written since. Real card, real commit path, real outbox
 * (fake-indexeddb); the server is a stand-in that holds the meal at revision 1, as a real one would:
 * the send before a server Undo (`flushOutboxNow`) runs only when a settings write is queued.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import { applyCoachAction, undoCoachAction } from "@/lib/coach/apply-client";
import { undoLog } from "@/lib/coach/apply-log";
import type { CoachAction } from "@/lib/coach/actions";
import type { AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { saveExtraNote } from "@/lib/log-note-client";
import { loadStore, saveStore } from "@/lib/store";
import { allOps } from "@/lib/sync/idb";
import { applyResult } from "@/lib/sync/outbox";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

type Row = Record<string, unknown>;
/** The one logged meal as the server holds it, and the server's Undo record of its card. */
const server = vi.hoisted(() => ({ entry: null as Row | null, undo: null as Row | null }));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: { getClaims: async () => ({ data: { claims: { sub: "user" } } }), getSession: async () => ({ data: { session: null } }) },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: server.entry, error: null }) }) }) }),
}) }));

const DATE = "2026-10-12";
const action: CoachAction = { kind: "log_meal", actionId: "card-1", date: DATE, slot: "snack", at: "12:30",
  title: "Chicken", flagged: [], items: [{ name: "Chicken breast", foodRefId: "aaaaaaaa-0000-4000-8000-000000000001",
    grams: 150, catalogFoodRevisionId: 7, kcalPer100g: 100, proteinPer100g: 20, carbsPer100g: 5, fatPer100g: 2,
    verdict: "allowed" }] };
const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (server.undo && url.startsWith("/api/coach/undo")) {
    if (url !== `/api/coach/undo/${String(server.undo.id)}`) {
      return Response.json(init?.method === "POST" ? { undo: server.undo } : { next: null, undos: [server.undo] });
    }
    server.undo = { ...server.undo, undoneAt: "2026-10-12T13:00:00.000Z" };
    return Response.json({ undo: server.undo, performed: "server" });
  }
  if (!url.includes("/api/log/commit")) return new Response("{}", { status: 404 });
  const req = JSON.parse(String(init?.body)) as LogCommitRequest;
  server.entry = { id: req.entry_id, eaten_at: req.eaten_at, tz: req.tz, local_date: req.local_date, slot: req.slot,
    title: req.title ?? null, method: req.method, note: null, rev: 1, deleted_at: null,
    items: req.items.map((line) => ({ ...line, entry_id: req.entry_id,
      snapshot: { energy_kcal: 150, protein: 30, carbohydrate: 7.5, fat_total: 3 } })) };
  return Response.json({ status: "ok", entry_id: req.entry_id, rev: 1, items: server.entry.items,
    totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 } });
}) as typeof fetch;

let h: AccountHandle;
beforeEach(async () => {
  server.entry = null; server.undo = null;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  h = await resetTestAccount(TEST_USER);
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  localStorage.clear();
  saveStore({ ...loadStore(), days: {} });
  resetLiveCommits();
});
afterEach(() => { vi.restoreAllMocks(); });

const cards = () => (loadStore().days[DATE]?.extras ?? []).map((card) => ({ name: card.name, note: card.note }));
const queued = async () => (await allOps(h)).filter((op) => op.entity === "log_entries");
/** The meal, logged online from Dash's card: the server holds it at revision 1 and nothing waits. */
async function logged() {
  const result = await applyCoachAction(action, { owner: TEST_USER, rules: STAMP, tz: "UTC", fetchImpl });
  if (result.status !== "applied" || result.token?.kind !== "log_meal") throw new Error(JSON.stringify(result));
  expect(result.token.baseRev).toBe(1);
  expect(await queued()).toEqual([]);
  return result.token;
}
const serverCanUndo = (entryId: string) => {
  server.undo = { id: "3f1b1a2c-0000-4000-8000-0000000000d1", actionId: "card-1", kind: "log_meal",
    appliedAt: "2026-10-12T12:31:00.000Z", expiresAt: "2999-01-01T00:00:00.000Z", undoneAt: null, expired: false,
    serverUndoable: true, target: { date: DATE, entryId } };
};

it("control: the server's Undo takes back a logged meal nobody changed", async () => {
  const token = await logged();
  serverCanUndo(token.entryId);
  await undoCoachAction("card-1", token, { owner: TEST_USER, fetchImpl });
  expect(cards()).toEqual([]);
});

// The send before it skips a queued note, and only the phone's own path looks at the queue.
it.fails("JG-020: the server's Undo leaves a meal alone while a note on it waits to be sent", async () => {
  const token = await logged();
  serverCanUndo(token.entryId);
  await saveExtraNote(DATE, token.entryId, "Felt good after this");
  expect((await queued()).map((op) => op.kind)).toEqual(["update"]);
  await undoCoachAction("card-1", token, { owner: TEST_USER, fetchImpl }).catch(() => {});
  expect({ cards: cards(), undoneOnServer: server.undo?.undoneAt }).toEqual({
    cards: [{ name: "Chicken", note: "Felt good after this" }], undoneOnServer: null });
});

// undoLog queues a delete without exact_rev, so the drain aims it at whatever revision is there now.
it.fails("JG-020: an Undo refused for another device's note does not delete that note with the meal", async () => {
  const token = await logged();
  await undoLog(token);
  const [op] = await queued();
  expect(op).toMatchObject({ kind: "delete", base_rev: 1 });
  // Another device wrote a note meanwhile, so the server refuses the delete and hands back its row.
  server.entry = { ...server.entry, rev: 2, note: "From my other phone" };
  await applyResult(h, { op_id: op.op_id, entity: op.entity, entity_id: op.entity_id, status: "conflict",
    current_rev: 2, current: server.entry } as never, op);
  expect((await queued()).map((left) => `${left.kind} at ${left.base_rev}`)).toEqual([]);
});

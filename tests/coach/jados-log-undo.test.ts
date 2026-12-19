// @vitest-environment jsdom
// JG-020: Undo of a logged meal vs. a note/time edited since (real commit path & fake-indexeddb).
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import { applyCoachAction, undoCoachAction } from "@/lib/coach/apply-client";
import { undoLog } from "@/lib/coach/apply-log";
import type { CoachAction } from "@/lib/coach/actions";
import { UNDO_ERRORS } from "@/lib/coach/undo-types";
import type { AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { saveExtraNote } from "@/lib/log-note-client";
import { saveExtraTime } from "@/lib/log-time-client";
import { loadStore, saveStore } from "@/lib/store";
import { allOps } from "@/lib/sync/idb";
import { applyResult } from "@/lib/sync/outbox";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

type Row = Record<string, unknown>;
const server = vi.hoisted(() => ({ entry: null as Row | null, undo: null as Row | null,
  asked: null as null | ((step: "read" | "perform") => void), refuses: null as string | null }));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: { getClaims: async () => ({ data: { claims: { sub: "user" } } }), getSession: async () => ({ data: { session: null } }) },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: server.entry, error: null }) }) }) }),
}) }));

const [DATE, NOTE] = ["2026-10-12", "Felt good after this"];
const action: CoachAction = { kind: "log_meal", actionId: "card-1", date: DATE, slot: "snack", at: "12:30",
  title: "Chicken", flagged: [], items: [{ name: "Chicken breast", foodRefId: "aaaaaaaa-0000-4000-8000-000000000001",
    grams: 150, catalogFoodRevisionId: 7, kcalPer100g: 100, proteinPer100g: 20, carbsPer100g: 5, fatPer100g: 2, verdict: "allowed" }] };
const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (server.undo && url.startsWith("/api/coach/undo")) {
    const performs = url === `/api/coach/undo/${String(server.undo.id)}`;
    server.asked?.(performs ? "perform" : "read");
    if (performs && server.refuses) return Response.json({ error: server.refuses }, { status: 409 });
    if (!performs) return Response.json(init?.method === "POST" ? { undo: server.undo } : { next: null, undos: [server.undo] });
    server.undo = { ...server.undo, undoneAt: "2026-10-12T13:00:00.000Z" };
    return Response.json({ undo: server.undo, performed: "server" });
  }
  if (!url.includes("/api/log/commit")) return new Response("{}", { status: 404 });
  const req = JSON.parse(String(init?.body)) as LogCommitRequest;
  server.entry = { id: req.entry_id, eaten_at: req.eaten_at, tz: req.tz, local_date: req.local_date, slot: req.slot,
    title: req.title ?? null, method: req.method, note: null, rev: 1, deleted_at: null,
    items: req.items.map((l) => ({ ...l, entry_id: req.entry_id, snapshot: { energy_kcal: 150, protein: 30, carbohydrate: 7.5, fat_total: 3 } })) };
  return Response.json({ status: "ok", entry_id: req.entry_id, rev: 1, items: server.entry.items,
    totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 } });
}) as typeof fetch;

let h: AccountHandle;
beforeEach(async () => {
  Object.assign(server, { entry: null, undo: null, asked: null, refuses: null });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  h = await resetTestAccount(TEST_USER);
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  localStorage.clear(); saveStore({ ...loadStore(), days: {} }); resetLiveCommits();
});
afterEach(() => vi.restoreAllMocks());

const cards = () => (loadStore().days[DATE]?.extras ?? []).map((c) => ({ name: c.name, note: c.note }));
const queued = async () => (await allOps(h)).filter((op) => op.entity === "log_entries");
const now = () => ({ cards: cards(), undoneOnServer: server.undo?.undoneAt });
const undoCard = (tok: Parameters<typeof undoCoachAction>[1]) =>
  undoCoachAction("card-1", tok, { owner: TEST_USER, fetchImpl }).then(() => "undone", (e: unknown) => (e as Error).message);
const during = (step: "read" | "perform", then: () => void) => {
  const real = server.asked;
  server.asked = (at) => { if (at === step) { server.asked = real; then(); } };
};
async function logged(withServerUndo = true) {
  const res = await applyCoachAction(action, { owner: TEST_USER, rules: STAMP, tz: "UTC", fetchImpl });
  if (res.status !== "applied" || res.token?.kind !== "log_meal") throw new Error(JSON.stringify(res));
  expect(res.token.baseRev).toBe(1); expect(await queued()).toEqual([]);
  if (withServerUndo) server.undo = { id: "3f1b1a2c-0000-4000-8000-0000000000d1", actionId: "card-1", kind: "log_meal",
    appliedAt: "2026-10-12T12:31:00.000Z", expiresAt: "2999-01-01T00:00:00.000Z", undoneAt: null, expired: false,
    serverUndoable: true, target: { date: DATE, entryId: res.token.entryId } };
  return res.token;
}

describe("JG-020: logged meal Undo vs. local and remote edits", () => {
  const kept = { cards: [{ name: "Chicken", note: NOTE }], undoneOnServer: null };
  it("undoes an unchanged meal", async () => {
    const tok = await logged();
    await undoCoachAction("card-1", tok, { owner: TEST_USER, fetchImpl }); expect(cards()).toEqual([]);
  });
  it.each([true, false])("leaves meal alone when note waits queued (hasToken=%s)", async (hasTok) => {
    const tok = await logged(); await saveExtraNote(DATE, tok.entryId, NOTE);
    expect((await queued()).map((op) => op.kind)).toEqual(["update"]);
    expect(await undoCard(hasTok ? tok : null)).not.toBe("undone"); expect(now()).toEqual(kept);
  });
  it.each([
    ["note while reading (with token)", true, (id: string) => saveExtraNote(DATE, id, NOTE), kept, false],
    ["note while reading (no token)", false, (id: string) => saveExtraNote(DATE, id, NOTE), kept, false],
    ["time while reading", true, (id: string) => saveExtraTime(DATE, id, "13:15"),
      { cards: [{ name: "Chicken", note: undefined }], undoneOnServer: null }, true],
  ])("refuses Undo on %s", async (_label, hasTok, edit, expected, checkQueue) => {
    const tok = await logged(); let saved: Promise<void> | undefined;
    during("read", () => { saved = edit(tok.entryId); });
    expect(await undoCard(hasTok ? tok : null)).not.toBe("undone");
    await saved; expect(now()).toEqual(expected);
    if (checkQueue) expect((await queued()).map((op) => op.kind)).toEqual(["update"]);
  });
  it.each([
    ["note", (id: string) => saveExtraNote(DATE, id, NOTE), "This entry has been removed."],
    ["time", (id: string) => saveExtraTime(DATE, id, "13:15"), "That entry is not on this phone."],
  ])("refuses %s saved during server Undo perform", async (_label, edit, err) => {
    const tok = await logged(); let saved: Promise<string> | undefined;
    during("perform", () => { saved = edit(tok.entryId).then(() => "saved", (e: unknown) => (e as Error).message); });
    expect(await undoCard(tok)).toBe("undone"); expect(await saved).toBe(err);
    expect(cards()).toEqual([]); expect(await queued()).toEqual([]);
  });
  it("allows note after server conflict", async () => {
    const tok = await logged(); let saved: Promise<void> | undefined;
    during("perform", () => { server.refuses = UNDO_ERRORS.conflict; saved = saveExtraNote(DATE, tok.entryId, NOTE); });
    expect(await undoCard(tok)).not.toBe("undone"); await saved; expect(now()).toEqual(kept);
  });
  it("falls back to local Undo on localOnly", async () => {
    const tok = await logged(); server.refuses = UNDO_ERRORS.localOnly;
    expect(await undoCard(tok)).toBe("undone"); expect(cards()).toEqual([]);
    expect((await queued()).map((op) => op.kind)).toEqual(["delete"]);
  });
  it("drops exact_rev conflict instead of deleting another device's note", async () => {
    const tok = await logged(false); await undoLog(tok);
    const [op] = await queued(); expect(op).toMatchObject({ kind: "delete", base_rev: 1 });
    server.entry = { ...server.entry, rev: 2, note: "From my other phone" };
    await applyResult(h, { op_id: op.op_id, entity: op.entity, entity_id: op.entity_id, status: "conflict",
      current_rev: 2, current: server.entry } as never, op);
    expect(await queued()).toEqual([]);
  });
});

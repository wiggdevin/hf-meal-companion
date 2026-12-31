// @vitest-environment jsdom
/** A waiting meal when the answer is lost, the tab closes or the phone is full: no edit is lost, no deleted meal comes back, and Sync now sends it. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logLabelFood } from "@/components/LogFoodSheet.picks";
import { useSyncStatus } from "@/components/SyncStatus";
import type { AccountHandle } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import type { LogCommitRequest } from "@/lib/log/contract";
import { deferredKey, takeDeferred } from "@/lib/log/deferred-store";
import { forgetLoggedEntry } from "@/lib/log/delete-entry";
import { resetEntryTurns } from "@/lib/log/entry-turn";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { opIdFor } from "@/lib/log/op-id";
import { MAX_ATTEMPTS, PENDING_LOG_KEY, readPending } from "@/lib/log/pending";
import { accountFoodRowId } from "@/lib/log/picked-commit";
import { drainDeferredPicks, readAllDeferred, retryDeferred } from "@/lib/log/picked-deferred";
import { retryPendingReconciles } from "@/lib/log/reconcile";
import { rememberFoodRef, resetFoodRefCache } from "@/lib/log-client";
import { saveExtraNote } from "@/lib/log-note-client";
import { saveExtraTime } from "@/lib/log-time-client";
import { TICKS_ITEM } from "@/lib/shopping/offline/ticks-item";
import { getDay, loadStore, saveStore, updateExtra } from "@/lib/store";
import { resetSyncPasses } from "@/lib/sync/client";
import { allOps, getMeta, putMeta, putRow } from "@/lib/sync/idb";
import { drainOutbox } from "@/lib/sync/outbox";
import { resetTestAccount } from "@/tests/helpers/account";
import { makeFood } from "@/tests/today/_fixtures";

type Row = Record<string, unknown>;
type Op = { op_id: string; entity_id: string; kind: string; base_rev: number | null; payload: Row };
/** Answers as apply_sync_op does: an op applies once, an edit only on the revision it was made on. `lose` drops the answer of a commit. */
const server = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>(), seen: new Set<string>(), posts: 0, lose: false, online: true, unread: false }));
const apply = (op: Op): Row => {
  const { op_id, entity_id: id, kind, payload } = op, held = server.rows.get(id), rev = Number(held?.rev ?? 0) + 1, at = new Date().toISOString();
  if (server.seen.has(op_id)) return { op_id, status: "duplicate" };
  if (kind !== "create" && !held) return { op_id, status: "gone" };
  if (kind !== "create" && held!.deleted_at) return { op_id, status: "deleted", deleted_at: held!.deleted_at };
  if (kind === "create" ? held : op.base_rev !== held!.rev) return { op_id, status: "conflict", entity: "log_entries", current_rev: held!.rev, current: held, at: held!.updated_at };
  server.seen.add(op_id);
  server.rows.set(id, kind === "delete" ? { ...held, rev, deleted_at: at, updated_at: at }
    : { ...payload, id, rev, note: payload.note ?? null, deleted_at: null, updated_at: at, items: (payload.items as Row[]).map((i) => ({ ...i, snapshot: { "1008": { amount: 265 } } })) });
  return { op_id, status: "applied", rev, seq: rev };
};
const send = async (ops: unknown[]) => ({ server_time: "", results: (ops as Op[]).map(apply) }) as never;
const web = (async (url: unknown, init?: RequestInit) => {
  if (!server.online) throw new TypeError("Failed to fetch");
  const body = init?.body ? JSON.parse(String(init.body)) as Row : {};
  if (String(url).startsWith("/api/sync/changes")) return Response.json({ changes: [], next_cursor: 0, has_more: false });
  if (url === "/api/sync/ops") return Response.json(await send(body.ops as Op[]));
  if (url !== "/api/log/commit") return Response.json({}, { status: 503 });
  server.posts += 1;
  const req = body as unknown as LogCommitRequest;
  apply({ op_id: opIdFor(req.entry_id, undefined), entity_id: req.entry_id, kind: "create", base_rev: null, payload: body });
  if (server.lose) throw new TypeError("Failed to fetch");
  const row = server.rows.get(req.entry_id)!;
  return Response.json({ status: "ok", entry_id: req.entry_id, rev: row.rev, items: row.items, totals: {} });
}) as unknown as typeof fetch;

vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: { getSession: async () => ({ data: { session: null } }) },
  from: (table: string) => ({
    select: () => ({ eq: (_c: string, id: string) => ({ maybeSingle: async () => server.online && !server.unread && table === "log_entries"
      ? { data: server.rows.get(id) ?? null, error: null } : { data: null, error: { message: "TypeError: Failed to fetch" } } }) }),
    upsert: () => ({ select: () => ({ single: async () => ({ data: null, error: { message: "TypeError: Failed to fetch" } }) }) }),
  }),
  rpc: async () => ({ data: null, error: { message: "TypeError: Failed to fetch" } }),
}) }));

const DATE = "2026-11-02", REF = "33333333-3333-4333-8333-333333333333", LATER = 10 * 60_000;
const OATS = makeFood("own-oats", "carb", { protein: 0.7, carbs: 3.4, fat: 0.4 }, { name: "Zed oats", updatedAt: "2026-11-01T00:00:00.000Z" });
const drain = () => drainDeferredPicks(h, { mint: async () => REF, fetchImpl: web, all: true });
const extras = () => getDay(DATE)?.extras ?? [];
const states = async () => (await readPending(h)).map((r) => r.state);
const onServer = () => [...server.rows.values()].filter((r) => !r.deleted_at);
const isOp = (value: unknown) => (value as { op_id?: unknown } | null)?.op_id !== undefined;
/** Every write that `full` matches fails, as it does on a phone without free space. */
const storage = (full: (value: unknown, key: unknown) => boolean) => {
  const put = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    if (full(value, key)) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    return key === undefined ? put.call(this, value) : put.call(this, value, key);
  });
};
/** The waiting record cannot be removed. */
const stuck = () => {
  const drop = IDBObjectStore.prototype.delete;
  return vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
    if (key === deferredKey(id)) throw new DOMException("The transaction was aborted.", "AbortError");
    return drop.call(this, key);
  });
};
/** What the tab only had in memory is gone. */
const reopen = () => { resetLiveCommits(); resetEntryTurns(); };
const syncAll = async (now = Date.now()) => {
  await retryPendingReconciles(h, () => now); await drain();
  // An op that met a newer revision goes again after a pause.
  for (let i = 0; i < 4; i += 1) await drainOutbox(h, send, () => now + i * 3_600_000);
};
/** The server got the meal. The phone heard nothing, and had no room for what `full` matches. */
const sentWithoutAnswer = async (full: (value: unknown, key: unknown) => boolean = () => true) => {
  const writes = storage(full);
  server.lose = true; await drain(); server.lose = false;
  writes.mockRestore();
  expect([onServer().length, (await readAllDeferred(h)).map((r) => r.entryId)]).toEqual([1, [id]]);
};

const refuses = (async () => Response.json({ status: "stale_revision" }, { status: 409 })) as unknown as typeof fetch;
/** A sync brings the row of the server, and its note on the card, while the meal still waits here. */
const pulled = async (over: Row = {}) => {
  const row = { ...server.rows.get(id), ...over, updated_at: new Date().toISOString() } as Row;
  server.rows.set(id, row); await putRow(h, "log_entries", id, row); updateExtra(DATE, id, { note: (row.note as string | null) ?? undefined });
};
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

let h: AccountHandle, id: string;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory(); reopen(); resetSyncPasses();
  Object.assign(server, { posts: 0, lose: false, online: true, unread: false }); server.rows.clear(); server.seen.clear();
  localStorage.clear(); h = await resetTestAccount(); resetFoodRefCache(); saveStore({ ...loadStore(), days: {} });
  vi.stubGlobal("fetch", web); vi.spyOn(console, "warn").mockImplementation(() => {});
  await logLabelFood(OATS, "meal-1", new Date(2026, 10, 2, 12, 0));
  id = extras()[0].id;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([["nothing", () => true], ["only its own record", (_v: unknown, key: unknown) => key !== deferredKey(id)]])(
  "sends an edit made after a lost answer, when the phone had room for %s", async (_name, full) => {
    await sentWithoutAnswer(full);
    reopen();
    await saveExtraNote(DATE, id, "felt good"); await saveExtraTime(DATE, id, "13:30");
    const moved = extras()[0].at;
    await syncAll();
    expect(server.rows.get(id)).toMatchObject({ rev: 2, note: "felt good", eaten_at: moved });
    expect([onServer().length, extras().map((e) => [e.id, e.note, e.at]), await readAllDeferred(h), await allOps(h)]).toEqual([1, [[id, "felt good", moved]], [], []]);
  });

it("sends the edit also when the second answer is lost and the queue takes the meal", async () => {
  await sentWithoutAnswer();
  await saveExtraNote(DATE, id, "felt good");
  server.lose = true; await drain(); server.lose = false;
  expect((await allOps(h)).map((op) => [op.kind, op.payload.note ?? null])).toEqual([["create", null], ["update", "felt good"]]);
  await syncAll();
  expect([onServer().map((r) => [r.rev, r.note]), extras().map((e) => e.note)]).toEqual([[[2, "felt good"]], ["felt good"]]);
});

it("keeps the edit when there is no room to queue it, and sends it the next time", async () => {
  await sentWithoutAnswer();
  await saveExtraNote(DATE, id, "felt good");
  const full = storage(isOp);
  await drain();
  full.mockRestore();
  expect([extras()[0].note, (await readAllDeferred(h)).map((r) => r.edits?.note)]).toEqual(["felt good", ["felt good"]]);
  await syncAll();
  expect([onServer().map((r) => r.note), await readAllDeferred(h)]).toEqual([["felt good"], []]);
});

it("joins the edit with a note from another phone, and sends only the last of two edits", async () => {
  await sentWithoutAnswer();
  await saveExtraNote(DATE, id, "first try");
  server.rows.set(id, { ...server.rows.get(id), rev: 2, note: "from the other phone", updated_at: new Date().toISOString() });
  await putRow(h, "log_entries", id, server.rows.get(id)!);
  await saveExtraNote(DATE, id, "felt good");
  await syncAll();
  expect(String(server.rows.get(id)?.note).split("\n").sort()).toEqual(["felt good", "from the other phone"]);
});

it.each([["cleared", "", null], ["changed", "from the other phone, and mine", "from the other phone, and mine"]])(
  "sends a note from another phone as the person %s it on a meal that still waits", async (_name, typed, stored) => {
    await sentWithoutAnswer();
    await pulled({ rev: 2, note: "from the other phone" });
    await saveExtraNote(DATE, id, typed);
    await syncAll();
    expect([server.rows.get(id)?.note, extras().map((e) => e.note ?? null), await allOps(h)]).toEqual([stored, [stored], []]);
  });

it("sends the newer of two notes when a refused meal is tried again", async () => {
  await sentWithoutAnswer();
  await saveExtraNote(DATE, id, "first try");
  await drainDeferredPicks(h, { mint: async () => REF, fetchImpl: refuses });
  await pulled();
  await saveExtraNote(DATE, id, "felt good");
  await retryDeferred(h, id);
  await syncAll();
  expect([server.rows.get(id)?.note, extras().map((e) => e.note)]).toEqual(["felt good", ["felt good"]]);
});

it("clears a note that went already, also when the waiting record could not be removed", async () => {
  await sentWithoutAnswer();
  await saveExtraNote(DATE, id, "felt good");
  const kept = stuck();
  await drain();
  await saveExtraNote(DATE, id, "");
  kept.mockRestore();
  await syncAll();
  expect([server.rows.get(id)?.note, extras().map((e) => e.note ?? null), await readAllDeferred(h)]).toEqual([null, [null], []]);
});

it("keeps the newer of two times when a note comes after them", async () => {
  await sentWithoutAnswer();
  await saveExtraTime(DATE, id, "13:30"); await tick();
  await pulled();
  await saveExtraTime(DATE, id, "14:45");
  const at = extras()[0].at;
  await drainOutbox(h, send); await tick();
  await saveExtraNote(DATE, id, "felt good");
  await syncAll();
  expect([server.rows.get(id)?.eaten_at, server.rows.get(id)?.note, extras()[0].at]).toEqual([at, "felt good", at]);
});

it("lets go of a delete when the tab closed before the meal was sent", async () => {
  await takeDeferred(h, id);
  reopen();
  await forgetLoggedEntry(DATE, id, h);
  // A request could still be on its way, so the delete is kept for a while.
  await syncAll();
  expect(await states()).toEqual(["deleted"]);
  await syncAll(Date.now() + LATER);
  expect([await states(), await allOps(h), await readAllDeferred(h), extras(), server.posts]).toEqual([[], [], [], [], 0]);
});

it("deletes the meal on the server when the send did arrive after all", async () => {
  await sentWithoutAnswer((_v, key) => key !== deferredKey(id));
  server.online = false; reopen();
  await forgetLoggedEntry(DATE, id, h);
  server.online = true;
  await syncAll(Date.now() + LATER);
  expect([onServer(), await states(), extras()]).toEqual([[], [], []]);
});

it.each([["has room again", false], ["is still full", true]])("deletes a meal that was sent without a mark, when the phone %s", async (_name, still) => {
  await sentWithoutAnswer();
  server.online = false; reopen();
  const full = still ? storage(() => true) : null;
  await forgetLoggedEntry(DATE, id, h);
  server.online = true;
  await retryPendingReconciles(h);
  full?.mockRestore(); reopen();
  await syncAll();
  expect([onServer(), await states(), extras(), await readAllDeferred(h)]).toEqual([[], [], [], []]);
});

it.each([["the delete is written", false], ["nothing can be written", true]])("does not send a deleted meal whose record cannot be removed, when %s", async (_name, none) => {
  const [kept, full] = [stuck(), none ? storage(() => true) : null];
  await forgetLoggedEntry(DATE, id, h);
  reopen();
  await syncAll(Date.now() + LATER);
  expect([extras(), server.posts, await states()]).toEqual([[], 0, ["deleted"]]);
  kept.mockRestore(); full?.mockRestore();
  await syncAll(Date.now() + LATER);
  expect([extras(), server.posts, await states(), await readAllDeferred(h)]).toEqual([[], 0, [], []]);
});

it("keeps the delete of a refused meal when an earlier send of it can have arrived", async () => {
  await sentWithoutAnswer();
  await drainDeferredPicks(h, { mint: async () => REF, fetchImpl: refuses });
  expect(extras()[0].notSaved).toContain("Not saved");
  await forgetLoggedEntry(DATE, id, h);
  await syncAll();
  expect([onServer(), extras(), await retryDeferred(h, id)]).toEqual([[], [], { status: "none" }]);
});

/** The outbox had no room and the waiting record is gone, so only the pending record has the meal. */
const heldByItsPendingRecord = async (over: Row = {}) => {
  const full = storage(isOp);
  server.online = false; await drain(); server.online = true;
  full.mockRestore();
  await putMeta(h, PENDING_LOG_KEY, (await getMeta<Row[]>(h, PENDING_LOG_KEY))!.map((r) => ({ ...r, ...over })));
  expect([await readAllDeferred(h), await allOps(h), server.rows.size]).toEqual([[], [], 0]);
};
const syncNow = async () => {
  const { result, unmount } = renderHook(() => useSyncStatus());
  await waitFor(() => expect(result.current.state.loaded).toBe(true));
  await act(async () => { result.current.onSync(); });
  await waitFor(() => expect(result.current.state.syncing).toBe(false));
  const said = result.current;
  unmount();
  return said;
};

it.each([["is due", {}], ["waits for its next try", { state: "needs_reconcile", attempts: 8, nextAttemptAt: Date.now() + 3_600_000 }],
  ["was given up", { state: "stale", attempts: MAX_ATTEMPTS }]])("sends a meal that only its pending record holds on Sync now, when it %s", async (_name, over) => {
  await heldByItsPendingRecord(over);
  const { syncStatus, state } = await syncNow();
  expect([syncStatus, state.pending, onServer().map((r) => r.id), server.posts, extras().map((e) => e.id)]).toEqual(["success", 0, [id], 1, [id]]);
});

it("does not say Synced when the server refuses a meal that only its pending record holds", async () => {
  await heldByItsPendingRecord();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => (url === "/api/log/commit" ? Response.json({ status: "invalid" }, { status: 422 }) : web(url, init)));
  expect((await syncNow()).syncStatus).toBe("error");
});

it("sends the later edit with the same Sync now, and says Synced only then", async () => {
  await sentWithoutAnswer();
  await saveExtraNote(DATE, id, "felt good");
  rememberFoodRef(`user-food:${await accountFoodRowId(OATS, h)}`, REF, h);
  const { syncStatus } = await syncNow();
  expect([syncStatus, onServer().map((r) => r.note), await allOps(h)]).toEqual(["success", ["felt good"], []]);
});

it("does not say Synced while a shopping tick is not sent", async () => {
  await drain();
  writeAccountItem(h, TICKS_ITEM, JSON.stringify([{ id: "l1", lineId: "l1", periodId: "p1", name: "Rice", checked: true, at: "2026-11-02T12:00:00.000Z" }]));
  const { syncStatus, state } = await syncNow();
  expect([syncStatus, state.pending]).toEqual(["error", 1]);
});

it("does not say Synced while the delete of a synced meal is not sent", async () => {
  await drain();
  server.online = false; await forgetLoggedEntry(DATE, id, h);
  expect(await states()).toEqual(["deleted"]);
  expect((await syncNow()).syncStatus).toBe("error");
  server.online = true;
  expect([(await syncNow()).syncStatus, onServer()]).toEqual(["success", []]);
});

it("does not say Synced while nobody could check whether a deleted meal arrived", async () => {
  await sentWithoutAnswer();
  server.online = false; reopen(); await forgetLoggedEntry(DATE, id, h); server.online = true;
  server.unread = true;
  const { syncStatus, state } = await syncNow();
  expect([syncStatus, state.pending, onServer().length]).toEqual(["error", 1, 1]);
  server.unread = false;
  expect([(await syncNow()).syncStatus, onServer(), await states()]).toEqual(["success", [], []]);
});

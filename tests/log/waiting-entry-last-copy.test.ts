// @vitest-environment jsdom
/** A meal that waits to be sent is never lost, never comes back after a delete, and never vanishes without a word. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logLabelFood } from "@/components/LogFoodSheet.picks";
import { loadSyncStatus, statusLine } from "@/components/SyncStatus";
import type { AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { deferredKey } from "@/lib/log/deferred-store";
import { forgetLoggedEntry } from "@/lib/log/delete-entry";
import { readPending } from "@/lib/log/pending";
import { drainDeferredPicks, readAllDeferred } from "@/lib/log/picked-deferred";
import { pendingEntryIds } from "@/lib/log-commit-client";
import { resetFoodRefCache } from "@/lib/log-client";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { allOps } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import { makeFood } from "@/tests/today/_fixtures";

vi.mock("@/lib/supabase/client", () => {
  const offline = async () => ({ data: null, error: { message: "TypeError: Failed to fetch" } });
  return { browserClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: offline, order: offline }), order: offline }), upsert: () => ({ select: () => ({ single: offline }) }) }),
    rpc: offline,
  }) };
});

const REF = "33333333-3333-4333-8333-333333333333", DATE = "2026-11-02";
const OATS = makeFood("own-oats", "carb", { protein: 0.7, carbs: 3.4, fat: 0.4 }, { name: "Zed oats", updatedAt: "2026-11-01T00:00:00.000Z" });
const mint = async () => REF;
const offline = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
const server = (status = 200, during = async () => {}) => {
  const sent: LogCommitRequest[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body)) as LogCommitRequest;
    sent[sent.length] = req; await during();
    const body = status === 200 ? { status: "ok", entry_id: req.entry_id, rev: 1, items: req.items.map((i) => ({ ...i, snapshot: {} })), totals: {} } : { status: "invalid" };
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { sent, fetchImpl };
};
const extras = () => getDay(DATE)?.extras ?? [];
const states = async () => (await readPending(h)).map((r) => r.state);
/** Every write that `full` matches fails, as it does on a phone without free space. */
const storage = (full: (value: unknown, key: unknown) => boolean) => {
  const put = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    if (full(value, key)) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    return key === undefined ? put.call(this, value) : put.call(this, value, key);
  });
};

let h: AccountHandle, id: string;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear(); h = await resetTestAccount(); resetFoodRefCache(); saveStore({ ...loadStore(), days: {} });
  vi.stubGlobal("fetch", offline); vi.spyOn(console, "warn").mockImplementation(() => {});
  await logLabelFood(OATS, "meal-1", new Date(2026, 10, 2, 12, 0));
  id = extras()[0].id;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, "locks"); });

it("keeps waiting when the phone has no space for it and the server does not answer", async () => {
  const full = storage(() => true);
  expect(await drainDeferredPicks(h, { mint, fetchImpl: offline })).toEqual({ committed: [], refused: [], waiting: [id] });
  full.mockRestore();
  expect([(await readAllDeferred(h)).map((r) => r.entryId), [...await pendingEntryIds(h)], extras().map((e) => e.id)]).toEqual([[id], [id], [id]]);
  const { sent, fetchImpl } = server();
  for (let i = 0; i < 2; i += 1) await drainDeferredPicks(h, { mint, fetchImpl });
  expect([sent.map((r) => r.entry_id), await readAllDeferred(h)]).toEqual([[id], []]);
});

it("keeps waiting when the phone has no space for it and something in front of the server answers", async () => {
  const full = storage(() => true), page = (async () => new Response("<html></html>", { status: 403, headers: { "content-type": "text/html" } })) as unknown as typeof fetch;
  expect((await drainDeferredPicks(h, { mint, fetchImpl: page })).waiting).toEqual([id]);
  full.mockRestore();
  const { sent, fetchImpl } = server();
  await drainDeferredPicks(h, { mint, fetchImpl });
  expect([sent.map((r) => r.entry_id), await readAllDeferred(h)]).toEqual([[id], []]);
});

it("keeps the request when a sign-in page answers 200 instead of the server (LOG-W3)", async () => {
  const portal = (async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } })) as unknown as typeof fetch;
  expect((await drainDeferredPicks(h, { mint, fetchImpl: portal })).committed.map((c) => c.result.status)).toEqual(["queued"]);
  expect((await allOps(h)).map((op) => [op.entity_id, op.kind])).toEqual([[id, "create"]]);
});

it("still sends it when the phone has no space and the server answers", async () => {
  storage(() => true);
  const { sent, fetchImpl } = server();
  expect((await drainDeferredPicks(h, { mint, fetchImpl })).committed.map((c) => c.entryId)).toEqual([id]);
  expect(sent.length).toBe(1);
});

it("keeps a delete made between the read of the entry and its send", async () => {
  const get = IDBObjectStore.prototype.get, { sent, fetchImpl } = server();
  let reads = 0, deleting: Promise<unknown> | null = null;
  vi.spyOn(IDBObjectStore.prototype, "get").mockImplementation(function (this: IDBObjectStore, key) {
    const answer = get.call(this, key);
    // The first read lists what waits, the second hands this entry to the send.
    if (key === deferredKey(id) && ++reads === 2) deleting = forgetLoggedEntry(DATE, id, h);
    return answer;
  });
  await drainDeferredPicks(h, { mint, fetchImpl });
  expect(await deleting).toBe("done");
  expect([sent.length, await states(), extras(), await readAllDeferred(h)]).toEqual([1, ["deleted"], [], []]);
});

it("does not send it when another tab deleted it before the send began", async () => {
  const { sent, fetchImpl } = server();
  let deleting: Promise<unknown> | null = null;
  const request = async (name: string, a: unknown, b?: unknown) => {
    const work = (b ?? a) as (lock: unknown) => unknown;
    if (name === `mc-log-commit:${id}` && !deleting) { deleting = forgetLoggedEntry(DATE, id, h); await deleting; }
    return work({});
  };
  Object.defineProperty(navigator, "locks", { value: { request }, configurable: true });
  await drainDeferredPicks(h, { mint, fetchImpl });
  expect([sent, await states(), extras(), await readAllDeferred(h)]).toEqual([[], ["deleted"], [], []]);
});

it("leaves no trace of a delete while nothing is being sent", async () => {
  expect(await forgetLoggedEntry(DATE, id, h)).toBe("done");
  expect([await states(), extras(), await readAllDeferred(h)]).toEqual([[], [], []]);
});

it("puts a refused meal back with its reason when the refusal cannot be saved", async () => {
  const full = storage((value) => (value as { refused?: unknown } | null)?.refused !== undefined);
  await drainDeferredPicks(h, { mint, fetchImpl: server(422).fetchImpl });
  expect(extras()).toEqual([expect.objectContaining({ id, notSaved: expect.stringContaining("Not saved") })]);
  full.mockRestore();
  expect((await drainDeferredPicks(h, { mint, fetchImpl: server(422).fetchImpl })).refused.map((r) => r.entryId)).toEqual([id]);
});

it("does not put a refused meal back that was removed meanwhile", async () => {
  const { fetchImpl } = server(422, async () => { await forgetLoggedEntry(DATE, id, h); });
  await drainDeferredPicks(h, { mint, fetchImpl });
  expect([extras(), await readAllDeferred(h)]).toEqual([[], []]);
});

it("is counted by the sync line, so it does not say that everything is sent", async () => {
  const signedIn = { auth: { getSession: async () => ({ data: { session: { user: { id: h.userId, email: "synthetic@example.test" } } } }) } };
  const line = async () => statusLine({ ...await loadSyncStatus(signedIn, h), syncing: false, loaded: true });
  expect(await line()).toContain("1 change waiting to send.");
  let during = "";
  await drainDeferredPicks(h, { mint, fetchImpl: server(200, async () => { during = await line(); }).fetchImpl });
  expect(during).toContain("1 change waiting to send.");
  expect(await line()).toContain("Everything is sent.");
});

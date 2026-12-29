// @vitest-environment jsdom
/** What happens on the phone after a waiting meal has reached the server. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logLabelFood } from "@/components/LogFoodSheet.picks";
import type { AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { deferredKey, editDeferred } from "@/lib/log/deferred-store";
import { forgetLoggedEntry } from "@/lib/log/delete-entry";
import { readPending } from "@/lib/log/pending";
import { drainDeferredPicks, readAllDeferred } from "@/lib/log/picked-deferred";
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
const extras = () => getDay(DATE)?.extras ?? [];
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

/** The answer to a request that the server already applied: the stored entry, not this send's edits. */
const replay = (async (_url: unknown, init?: RequestInit) => {
  const req = JSON.parse(String(init?.body)) as LogCommitRequest;
  return Response.json({ status: "ok", replayed: true, entry_id: req.entry_id, rev: 1, items: req.items.map((i) => ({ ...i, snapshot: {} })), totals: {} });
}) as unknown as typeof fetch;

it("queues a note and time changed after a send whose answer was lost (LOG-W1)", async () => {
  const full = storage(() => true);
  await drainDeferredPicks(h, { mint, fetchImpl: offline });
  full.mockRestore();
  const at = new Date(2026, 10, 2, 13, 0).toISOString();
  await editDeferred(h, id, { note: "felt fine", at });
  await drainDeferredPicks(h, { mint, fetchImpl: replay });
  expect(await readAllDeferred(h)).toEqual([]);
  expect((await allOps(h)).map((op) => [op.entity_id, op.kind, op.base_rev, op.payload.note, op.payload.eaten_at]))
    .toEqual([[id, "update", 1, "felt fine", at]]);
});

const answer = (status: number) => (async (_url: unknown, init?: RequestInit) => {
  const req = JSON.parse(String(init?.body)) as LogCommitRequest;
  return Response.json(status === 200 ? { status: "ok", entry_id: req.entry_id, rev: 1, items: req.items.map((i) => ({ ...i, snapshot: {} })), totals: {} } : { status: "invalid" }, { status });
}) as unknown as typeof fetch;

it("takes \"Not saved\" off the card when a later send succeeds (LOG-W2)", async () => {
  const full = storage((value) => (value as { refused?: unknown } | null)?.refused !== undefined);
  await drainDeferredPicks(h, { mint, fetchImpl: answer(422) });
  expect(extras()[0].notSaved).toContain("Not saved");
  full.mockRestore();
  await drainDeferredPicks(h, { mint, fetchImpl: answer(200) });
  expect([extras().map((e) => [e.id, e.notSaved, e.localOnly]), await readAllDeferred(h)]).toEqual([[[id, undefined, undefined]], []]);
});

it("removes a meal for good when no request ever left the phone (LOG-W4)", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  // No room for the queued write or the pending record; the waiting record can still be changed.
  const full = storage((_value, key) => key !== deferredKey(id));
  await drainDeferredPicks(h, { mint, fetchImpl: offline });
  full.mockRestore();
  expect((await readAllDeferred(h)).map((r) => r.sending)).toEqual([undefined]);
  expect(await forgetLoggedEntry(DATE, id, h)).toBe("done");
  expect([(await readPending(h)).map((r) => r.state), extras(), await readAllDeferred(h)]).toEqual([[], [], []]);
});

it("keeps the delete waiting when a request may have left the phone (LOG-W4)", async () => {
  const full = storage((_value, key) => key !== deferredKey(id));
  await drainDeferredPicks(h, { mint, fetchImpl: offline });
  full.mockRestore();
  expect((await readAllDeferred(h)).map((r) => r.sending)).toEqual([true]);
});

const recordStays = () => {
  const del = IDBObjectStore.prototype.delete;
  return vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (this: IDBObjectStore, key) {
    if (key === deferredKey(id)) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    return del.call(this, key);
  });
};
const counted = () => {
  const sent: string[] = [], ok = answer(200);
  return { sent, fetchImpl: ((url: string, init?: RequestInit) => { sent.push(url); return ok(url, init); }) as unknown as typeof fetch };
};

it.each([["", false], [", also when the done mark cannot be written", true]])(
  "does not send a saved meal again when its waiting record survives%s (LOG-W5)", async (_name, markFails) => {
    const stuck = recordStays();
    const full = markFails ? storage((value) => (value as { done?: unknown } | null)?.done !== undefined) : undefined;
    const { sent, fetchImpl } = counted();
    await drainDeferredPicks(h, { mint, fetchImpl });
    expect(sent.length).toBe(1);
    stuck.mockRestore(); full?.mockRestore();
    await drainDeferredPicks(h, { mint, fetchImpl });
    expect([sent.length, await readAllDeferred(h), extras().map((e) => e.id)]).toEqual([1, [], [id]]);
  });

it.each([["", false], [", also when the done mark cannot be written", true]])(
  "queues a changed note once when the waiting record survives%s (LOG-W5)", async (_name, markFails) => {
    const full = storage(() => true);
    await drainDeferredPicks(h, { mint, fetchImpl: offline });
    full.mockRestore();
    await editDeferred(h, id, { note: "felt fine", at: new Date(2026, 10, 2, 13, 0).toISOString() });
    const stuck = recordStays();
    const noMark = markFails ? storage((value) => (value as { done?: unknown } | null)?.done !== undefined) : undefined;
    await drainDeferredPicks(h, { mint, fetchImpl: replay });
    stuck.mockRestore(); noMark?.mockRestore();
    await drainDeferredPicks(h, { mint, fetchImpl: replay });
    expect([(await allOps(h)).map((op) => [op.kind, op.payload.note]), await readAllDeferred(h)]).toEqual([[["update", "felt fine"]], []]);
  });

it("drops a meal the server says was removed, and does not put its card back (LOG-W5)", async () => {
  const removed = (async () => Response.json({ status: "deleted", deleted_at: "2026-11-02T21:00:00.000Z" }, { status: 410 })) as unknown as typeof fetch;
  const report = await drainDeferredPicks(h, { mint, fetchImpl: removed });
  expect([report.refused, extras(), await readAllDeferred(h)]).toEqual([[], [], []]);
});

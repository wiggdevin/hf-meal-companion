// @vitest-environment jsdom
/** What happens on the phone after a waiting meal has reached the server. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logLabelFood } from "@/components/LogFoodSheet.picks";
import type { AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { deferredKey, editDeferred } from "@/lib/log/deferred-store";
import { drainDeferredPicks, readAllDeferred } from "@/lib/log/picked-deferred";
import { resetFoodRefCache } from "@/lib/log-client";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { allOps, putRow } from "@/lib/sync/idb";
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

it("keeps the delete waiting when a request may have left the phone (LOG-W4)", async () => {
  const full = storage((_value, key) => key !== deferredKey(id));
  await drainDeferredPicks(h, { mint, fetchImpl: offline });
  full.mockRestore();
  expect((await readAllDeferred(h)).map((r) => r.sending)).toEqual([true]);
});

/** The answer was lost and a pull brought the row. The meal is sent again, and the answer brings its marks. */
const pulled = async () => {
  const full = storage(() => true);
  await drainDeferredPicks(h, { mint, fetchImpl: offline });
  full.mockRestore();
  await putRow(h, "log_entries", id, { id, local_date: DATE, eaten_at: new Date(2026, 10, 2, 12, 0).toISOString(), tz: "UTC", slot: "meal-1", method: "search", note: "from the other phone", rev: 2, items: [{ id: "i1", food_ref_id: REF, seq: 0, grams: 100, unit: "g", snapshot: {} }] });
};
const marked = (async (url: unknown, init?: RequestInit) => {
  const body = await (await replay(url as string, init)).json() as object;
  return Response.json({ ...body, flagged: [{ path: "items.0", message: "avoid:milk" }] });
}) as unknown as typeof fetch;

it("puts the server's food-rule mark on a card whose row a pull brought first", async () => {
  await pulled();
  const report = await drainDeferredPicks(h, { mint, fetchImpl: marked });
  expect([extras()[0].flags, await readAllDeferred(h), report.committed.map((c) => c.entryId)]).toEqual([["milk"], [], [id]]);
});

it("drops a meal the server says was removed, and does not put its card back (LOG-W5)", async () => {
  const removed = (async () => Response.json({ status: "deleted", deleted_at: "2026-11-02T21:00:00.000Z" }, { status: 410 })) as unknown as typeof fetch;
  const report = await drainDeferredPicks(h, { mint, fetchImpl: removed });
  expect([report.refused, extras(), await readAllDeferred(h)]).toEqual([[], [], []]);
});

it("keeps the send mark when a request left a phone that reports no network", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const full = storage((_value, key) => key !== deferredKey(id));
  await drainDeferredPicks(h, { mint, fetchImpl: offline });
  full.mockRestore();
  expect((await readAllDeferred(h)).map((r) => r.sending)).toEqual([true]);
});

it("queues no second write for a note the first send carried, so a later clear stands", async () => {
  await editDeferred(h, id, { note: "felt fine" });
  const sent: string[] = [];
  const full = storage((_value, key) => key !== deferredKey(id));
  await drainDeferredPicks(h, { mint, fetchImpl: (async (_url: unknown, init?: RequestInit) => {
    sent.push((JSON.parse(String(init?.body)) as LogCommitRequest).note ?? ""); throw new TypeError("Failed to fetch");
  }) as unknown as typeof fetch });
  full.mockRestore();
  expect(sent).toEqual(["felt fine"]);
  await putRow(h, "log_entries", id, { id, local_date: DATE, eaten_at: new Date(2026, 10, 2, 12, 0).toISOString(), tz: "UTC", slot: "meal-1", method: "search", note: null, rev: 2, items: [{ id: "i1", food_ref_id: REF, seq: 0, grams: 100, unit: "g", snapshot: {} }] });
  await drainDeferredPicks(h, { mint, fetchImpl: replay });
  expect(await allOps(h)).toEqual([]);
});

it("puts the card back when the row was pulled and the card was never stored", async () => {
  await pulled();
  saveStore({ ...loadStore(), days: {} });
  await drainDeferredPicks(h, { mint, fetchImpl: replay });
  expect(extras().map((e) => e.id)).toEqual([id]);
});

it("shows the refusal when the pulled meal's food was retired before the second send", async () => {
  await pulled();
  await drainDeferredPicks(h, { mint, fetchImpl: (async () => Response.json({ status: "stale_revision" }, { status: 409 })) as unknown as typeof fetch });
  expect(extras()[0]?.notSaved).toContain("Not saved");
});

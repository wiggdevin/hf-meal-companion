// @vitest-environment jsdom
/** Undo of a coach delete puts a waiting entry back as it waited, never as a commit with ids the server refuses. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logLabelFood } from "@/components/LogFoodSheet.picks";
import { applyDeleteEntry, undoDeleteEntry } from "@/lib/coach/apply-entries";
import type { AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { drainDeferredPicks, readAllDeferred } from "@/lib/log/picked-deferred";
import { resetFoodRefCache } from "@/lib/log-client";
import { getDay, loadStore, saveStore, updateExtra } from "@/lib/store";
import { allOps, getRow, putRow } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import { makeFood } from "@/tests/today/_fixtures";

vi.mock("@/lib/supabase/client", () => ({ browserClient: () => { throw new Error("offline"); } }));
const REF = "33333333-3333-4333-8333-333333333333", DATE = "2026-11-02";
const OATS = makeFood("own-oats", "carb", { protein: 0.7, carbs: 3.4, fat: 0.4 }, { name: "Zed oats", updatedAt: "2026-11-01T00:00:00.000Z" });
const offline = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
const extras = () => getDay(DATE)?.extras ?? [];

let h: AccountHandle, id: string;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear(); h = await resetTestAccount(); resetFoodRefCache(); saveStore({ ...loadStore(), days: {} });
  vi.stubGlobal("fetch", offline); vi.spyOn(console, "warn").mockImplementation(() => {});
  await logLabelFood(OATS, "meal-1", new Date(2026, 10, 2, 12, 0));
  id = extras()[0].id;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const remove = async () => {
  const result = await applyDeleteEntry({ kind: "delete_entry", actionId: "a", flagged: [], entryId: id, what: "Zed oats" }, { tz: "UTC" });
  if (result.status !== "applied" || result.token.kind !== "delete_entry") throw new Error("not removed");
  return JSON.parse(JSON.stringify(result.token)) as typeof result.token;
};

it("restores the waiting record with its slot, and it sends with a server food id", async () => {
  const token = await remove();
  expect([extras(), await readAllDeferred(h)]).toEqual([[], []]);
  await undoDeleteEntry(token);
  const [record] = await readAllDeferred(h);
  expect([record.slot, record.sending, await allOps(h), extras().map((e) => e.id)]).toEqual(["meal-1", undefined, [], [record.entryId]]);
  const sent: LogCommitRequest[] = [];
  await drainDeferredPicks(h, { mint: async () => REF, fetchImpl: (async (_u: unknown, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body)) as LogCommitRequest; sent.push(req);
    return new Response(JSON.stringify({ status: "ok", entry_id: req.entry_id, rev: 1, items: req.items.map((i) => ({ ...i, snapshot: {} })), totals: {} }),
      { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch });
  expect(sent.map((r) => [r.entry_id, r.slot, r.items[0].food_ref_id])).toEqual([[record.entryId, "meal-1", REF]]);
});

it("puts nothing into another account", async () => {
  const token = await remove();
  const other = await resetTestAccount("99999999-9999-4999-8999-999999999999");
  saveStore({ ...loadStore(), days: {} });
  await expect(undoDeleteEntry(token)).rejects.toThrow("cannot be put back");
  expect([await readAllDeferred(other), await allOps(other), extras()]).toEqual([[], [], []]);
});

/** The server took the meal, and removing its waiting record failed. */
it.each([["marked done", false], ["with only a pulled row", true]])(
  "sends a saved meal again under its new id when its record is left over, %s", async (_name, noMark) => {
    const del = IDBObjectStore.prototype.delete, put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (this: IDBObjectStore, key) {
      if (key === `deferred_pick:${id}`) throw new DOMException("full", "QuotaExceededError");
      return del.call(this, key);
    });
    if (noMark) vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if ((value as { done?: unknown } | null)?.done !== undefined) throw new DOMException("full", "QuotaExceededError");
      return key === undefined ? put.call(this, value) : put.call(this, value, key);
    });
    const sent: LogCommitRequest[] = [];
    const ok = (async (_u: unknown, init?: RequestInit) => {
      const req = JSON.parse(String(init?.body)) as LogCommitRequest; sent.push(req);
      return Response.json({ status: "ok", entry_id: req.entry_id, rev: 1, items: req.items.map((i) => ({ ...i, snapshot: {} })), totals: {} });
    }) as unknown as typeof fetch;
    await drainDeferredPicks(h, { mint: async () => REF, fetchImpl: ok });
    expect([sent.length, (await getRow(h, "log_entries", id) as { rev?: number }).rev]).toEqual([1, 1]);
    vi.restoreAllMocks(); vi.spyOn(console, "warn").mockImplementation(() => {});
    // The meal got a later time, as a sync from another phone brings it.
    const later = "2026-11-02T18:45:00.000Z";
    await putRow(h, "log_entries", id, { ...(await getRow(h, "log_entries", id) as object), eaten_at: later, rev: 2 });
    updateExtra(DATE, id, { at: later });
    const token = await remove();
    vi.stubGlobal("fetch", ok);
    await undoDeleteEntry(token);
    await drainDeferredPicks(h, { mint: async () => REF, fetchImpl: ok });
    const back = extras().map((e) => e.id);
    expect([back.length, back[0] === id, sent.slice(1).map((r) => [r.entry_id, r.items[0].food_ref_id, r.eaten_at])]).toEqual([1, false, [[back[0], REF, later]]]);
  });

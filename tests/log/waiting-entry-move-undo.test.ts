// @vitest-environment jsdom
/** Undo of a coach move puts back the zone the entry had before that move, not the first one it was logged in. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logLabelFood } from "@/components/LogFoodSheet.picks";
import { applyMoveEntry, undoMoveEntry } from "@/lib/coach/apply-entries";
import type { AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { drainDeferredPicks } from "@/lib/log/picked-deferred";
import { resetFoodRefCache } from "@/lib/log-client";
import { getDay, loadStore, saveStore } from "@/lib/store";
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

const move = async (at: string, tz: string) => {
  const result = await applyMoveEntry({ kind: "move_entry", entryId: id, at, what: "Zed oats", actionId: "a", flagged: [] } as never, { tz });
  if (result.status !== "applied" || result.token.kind !== "move_entry") throw new Error("not moved");
  return result.token;
};

it("sends the zone of the first move after the second move is undone (LOG-14)", async () => {
  await move("13:00", "Asia/Tokyo");
  const first = extras()[0].at;
  await undoMoveEntry(await move("14:00", "America/New_York"));
  const sent: LogCommitRequest[] = [];
  await drainDeferredPicks(h, { mint: async () => REF, fetchImpl: (async (_u: unknown, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body)) as LogCommitRequest; sent.push(req);
    return Response.json({ status: "ok", entry_id: req.entry_id, rev: 1, items: req.items.map((i) => ({ ...i, snapshot: {} })), totals: {} });
  }) as unknown as typeof fetch });
  expect(sent.map((r) => [r.tz, Date.parse(r.eaten_at), r.local_date])).toEqual([["Asia/Tokyo", Date.parse(first), DATE]]);
});

it("takes the zone from the row when a saved meal's record is left over", async () => {
  const del = IDBObjectStore.prototype.delete;
  vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (this: IDBObjectStore, key) {
    if (key === `deferred_pick:${id}`) throw new DOMException("full", "QuotaExceededError");
    return del.call(this, key);
  });
  await drainDeferredPicks(h, { mint: async () => REF, fetchImpl: (async (_u: unknown, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body)) as LogCommitRequest;
    return Response.json({ status: "ok", entry_id: req.entry_id, rev: 1, items: req.items.map((i) => ({ ...i, snapshot: {} })), totals: {} });
  }) as unknown as typeof fetch });
  // The zone was changed on another phone since.
  await putRow(h, "log_entries", id, { ...(await getRow(h, "log_entries", id) as object), tz: "Asia/Tokyo", rev: 2 });
  await undoMoveEntry(await move("14:00", "America/New_York"));
  expect((await allOps(h)).at(-1)?.payload.tz).toBe("Asia/Tokyo");
});

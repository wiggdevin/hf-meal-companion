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
import { getDay, loadStore, saveStore } from "@/lib/store";
import { allOps } from "@/lib/sync/idb";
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

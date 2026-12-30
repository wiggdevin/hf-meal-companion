// @vitest-environment jsdom
/** A meal that waits to be sent, deleted by the coach and brought back with Undo, still waits and is sent. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logLabelFood } from "@/components/LogFoodSheet.picks";
import { applyDeleteEntry, undoDeleteEntry } from "@/lib/coach/apply-entries";
import type { AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { drainDeferredPicks, readAllDeferred } from "@/lib/log/picked-deferred";
import { resetFoodRefCache } from "@/lib/log-client";
import { EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import { saveEatenSlot, saveItemOverride } from "@/lib/plan-day-client";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { expectAppliedToken } from "@/tests/coach/_w4c1_helpers";
import { makeFood } from "@/tests/today/_fixtures";

vi.mock("@/lib/supabase/client", () => {
  const offline = async () => ({ data: null, error: { message: "TypeError: Failed to fetch" } });
  return { browserClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: offline, order: offline }), order: offline }), upsert: () => ({ select: () => ({ single: offline }) }) }),
    rpc: offline,
  }) };
});

const DATE = "2026-11-02";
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

const remove = async () => JSON.parse(JSON.stringify(expectAppliedToken(
  await applyDeleteEntry({ kind: "delete_entry", actionId: "a1", flagged: [], entryId: id, what: "Zed oats" }, { tz: "UTC", account: h }), "delete_entry")));

it("waits again after Undo, and is sent once the food can be saved", async () => {
  const token = await remove();
  expect([extras(), await readAllDeferred(h)]).toEqual([[], []]);
  await undoDeleteEntry(token);
  const back = extras()[0];
  expect([extras().length, back.id === id, (await readAllDeferred(h)).map((r) => r.entryId)]).toEqual([1, false, [back.id]]);
  const sent: LogCommitRequest[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body)) as LogCommitRequest;
    sent.push(req);
    return new Response(JSON.stringify({ status: "ok", entry_id: req.entry_id, rev: 1, items: req.items.map((i) => ({ ...i, snapshot: {} })), totals: {} }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  await drainDeferredPicks(h, { mint: async () => "33333333-3333-4333-8333-333333333333", fetchImpl });
  expect([sent.map((r) => r.entry_id), await readAllDeferred(h), extras().map((e) => e.id)]).toEqual([[back.id], [], [back.id]]);
});

it("stands for its planned meal again after Undo, so the meal is not counted twice", async () => {
  const at = "2026-11-02T12:00:00.000Z", shell = () => [getDay(DATE)?.itemOverrides?.["meal-1"]?.title, getDay(DATE)?.eaten?.["meal-1"]];
  await saveItemOverride(DATE, "meal-1", { baseMealId: null, title: EATEN_LOGGED_NAME, components: [] }, { account: h });
  await saveEatenSlot(DATE, "meal-1", at, at);
  expect(shell()).toEqual([EATEN_LOGGED_NAME, at]);
  const token = await remove();
  expect(shell()).toEqual([undefined, undefined]);
  await undoDeleteEntry(token);
  expect(shell()).toEqual([EATEN_LOGGED_NAME, at]);
});

it("is not put back into another account", async () => {
  const token = await remove();
  const other = await resetTestAccount("99999999-9999-4999-8999-999999999999");
  await expect(undoDeleteEntry(token)).rejects.toThrow();
  expect([extras(), await readAllDeferred(other)]).toEqual([[], []]);
});

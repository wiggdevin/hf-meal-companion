// @vitest-environment jsdom
/** Sync now sends waiting meals at once, and the status line counts a meal that only its pending record holds. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logLabelFood } from "@/components/LogFoodSheet.picks";
import { loadSyncStatus, statusLine, useSyncStatus } from "@/components/SyncStatus";
import type { AccountHandle } from "@/lib/device/account";
import { deferredKey } from "@/lib/log/deferred-store";
import { drainDeferredPicks, readAllDeferred } from "@/lib/log/picked-deferred";
import { rememberFoodRef, resetFoodRefCache } from "@/lib/log-client";
import { writeAccountItem } from "@/lib/device/account-storage";
import { accountFoodRowId } from "@/lib/log/picked-commit";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { getMeta, putMeta } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import { makeFood } from "@/tests/today/_fixtures";

vi.mock("@/lib/sync/client", async (actual) => ({ ...await actual<object>(), syncOnce: async () => ({ push: { failed: false } }) }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: { getSession: async () => ({ data: { session: null } }) },
  from: () => { throw new Error("offline"); }, rpc: () => { throw new Error("offline"); },
}) }));
const DATE = "2026-11-02";
const OATS = makeFood("own-oats", "carb", { protein: 0.7, carbs: 3.4, fat: 0.4 }, { name: "Zed oats", updatedAt: "2026-11-01T00:00:00.000Z" });
const offline = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;

/** The food already has its server ref, under the row id the meal resolves it by. */
const knowTheFood = async () => rememberFoodRef(`user-food:${await accountFoodRowId(OATS, h)}`, "33333333-3333-4333-8333-333333333333", h);

let h: AccountHandle, id: string;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear(); h = await resetTestAccount(); resetFoodRefCache(); saveStore({ ...loadStore(), days: {} });
  vi.stubGlobal("fetch", offline); vi.spyOn(console, "warn").mockImplementation(() => {});
  await logLabelFood(OATS, "meal-1", new Date(2026, 10, 2, 12, 0));
  id = getDay(DATE)!.extras![0].id;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** The outbox is full, so only the pending record takes the meal. */
const heldByPendingRecordOnly = async () => {
  const put = IDBObjectStore.prototype.put;
  const full = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    if ((value as { op_id?: unknown } | null)?.op_id !== undefined) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    return key === undefined ? put.call(this, value) : put.call(this, value, key);
  });
  await drainDeferredPicks(h, { mint: async () => "33333333-3333-4333-8333-333333333333", fetchImpl: offline });
  full.mockRestore();
  expect(await readAllDeferred(h)).toEqual([]);
};

it("counts a meal that only its pending record holds (LOG-W6)", async () => {
  await heldByPendingRecordOnly();
  expect((await loadSyncStatus(undefined, h)).pending).toBe(1);
  expect(statusLine({ ...await loadSyncStatus(undefined, h), syncing: false, loaded: true })).toContain("1 change waiting to send.");
  // So do the shopping ticks that wait for a connection, and not the ones that the server has.
  writeAccountItem(h, "shopping-ticks", JSON.stringify([{ id: "soap", checked: true }, { id: "rice", checked: true, sent: true }]));
  expect((await loadSyncStatus(undefined, h)).pending).toBe(2);
  const other = await resetTestAccount("22222222-2222-4222-8222-222222222222");
  expect((await loadSyncStatus(undefined, other)).pending).toBe(0);
});

it("sends a waiting meal on Sync now even before its next try is due (LOG-W6)", async () => {
  const held = await getMeta<object>(h, deferredKey(id));
  await putMeta(h, deferredKey(id), { ...held, attempts: 9, nextAttemptAt: Date.now() + 3_600_000 });
  await knowTheFood();
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => {
    if (url === "/api/log/commit") sent.push((JSON.parse(String(init?.body)) as { entry_id: string }).entry_id);
    return Response.json({}, { status: 503 });
  });
  const { result } = renderHook(() => useSyncStatus());
  await waitFor(() => expect(result.current.state.loaded).toBe(true));
  await act(async () => { result.current.onSync(); });
  await waitFor(() => expect(sent).toEqual([id]));
});

it("does not say Synced while the meal's food cannot be resolved", async () => {
  const { result } = renderHook(() => useSyncStatus());
  await waitFor(() => expect(result.current.state.loaded).toBe(true));
  await act(async () => { result.current.onSync(); });
  await waitFor(() => expect(result.current.syncStatus).toBe("error"));
});

it.each([["refused", 422], ["kept for later", 503]])("does not say Synced when the waiting meal is %s", async (_name, status) => {
  await knowTheFood();
  let sent = 0;
  vi.stubGlobal("fetch", async (url: unknown) => { if (url === "/api/log/commit") sent += 1; return Response.json({ status: "invalid" }, { status }); });
  const { result } = renderHook(() => useSyncStatus());
  await waitFor(() => expect(result.current.state.loaded).toBe(true));
  await act(async () => { result.current.onSync(); });
  await waitFor(() => expect(result.current.syncStatus).toBe("error"));
  expect(sent).toBe(1);
});

it("does not say Synced while only a pending record holds the meal", async () => {
  await heldByPendingRecordOnly();
  const { result } = renderHook(() => useSyncStatus());
  await waitFor(() => expect(result.current.state.pending).toBe(1));
  await act(async () => { result.current.onSync(); });
  await waitFor(() => expect(result.current.syncStatus).not.toBe("pending"));
  expect(result.current.syncStatus).toBe("error");
});

it("resolves a waiting meal's food once when Sync now overlaps the reconnect pass", async () => {
  const mint = vi.fn(async () => { await new Promise((r) => setTimeout(r, 20)); return "33333333-3333-4333-8333-333333333333"; });
  const sent: unknown[] = [];
  const fetchImpl = (async (url: unknown) => { sent.push(url); return Response.json({}, { status: 503 }); }) as unknown as typeof fetch;
  await Promise.all([drainDeferredPicks(h, { mint, fetchImpl }), drainDeferredPicks(h, { mint, fetchImpl, all: true })]);
  expect([mint.mock.calls.length, sent.length]).toEqual([1, 1]);
});

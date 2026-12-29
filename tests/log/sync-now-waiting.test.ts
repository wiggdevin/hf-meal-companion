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

let h: AccountHandle, id: string;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear(); h = await resetTestAccount(); resetFoodRefCache(); saveStore({ ...loadStore(), days: {} });
  vi.stubGlobal("fetch", offline); vi.spyOn(console, "warn").mockImplementation(() => {});
  await logLabelFood(OATS, "meal-1", new Date(2026, 10, 2, 12, 0));
  id = getDay(DATE)!.extras![0].id;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("counts a meal that only its pending record holds (LOG-W6)", async () => {
  const put = IDBObjectStore.prototype.put;
  const full = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    if ((value as { op_id?: unknown } | null)?.op_id !== undefined) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    return key === undefined ? put.call(this, value) : put.call(this, value, key);
  });
  await drainDeferredPicks(h, { mint: async () => "33333333-3333-4333-8333-333333333333", fetchImpl: offline });
  full.mockRestore();
  expect(await readAllDeferred(h)).toEqual([]);
  expect((await loadSyncStatus(undefined, h)).pending).toBe(1);
  expect(statusLine({ ...await loadSyncStatus(undefined, h), syncing: false, loaded: true })).toContain("1 change waiting to send.");
  const other = await resetTestAccount("22222222-2222-4222-8222-222222222222");
  expect((await loadSyncStatus(undefined, other)).pending).toBe(0);
});

it("sends a waiting meal on Sync now even before its next try is due (LOG-W6)", async () => {
  const held = await getMeta<object>(h, deferredKey(id));
  await putMeta(h, deferredKey(id), { ...held, attempts: 9, nextAttemptAt: Date.now() + 3_600_000 });
  const { result } = renderHook(() => useSyncStatus());
  await waitFor(() => expect(result.current.state.loaded).toBe(true));
  await act(async () => { result.current.onSync(); });
  await waitFor(async () => expect((await readAllDeferred(h))[0]?.attempts ?? 0).not.toBe(9));
});

it("does not say Synced while the meal's food cannot be resolved", async () => {
  const { result } = renderHook(() => useSyncStatus());
  await waitFor(() => expect(result.current.state.loaded).toBe(true));
  await act(async () => { result.current.onSync(); });
  await waitFor(() => expect(result.current.syncStatus).toBe("error"));
});

it.each([["refused", 422], ["kept for later", 503]])("does not say Synced when the waiting meal is %s", async (_name, status) => {
  rememberFoodRef(`user-food:${OATS.id}`, "33333333-3333-4333-8333-333333333333", h);
  vi.stubGlobal("fetch", async () => Response.json({ status: "invalid" }, { status }));
  const { result } = renderHook(() => useSyncStatus());
  await waitFor(() => expect(result.current.state.loaded).toBe(true));
  await act(async () => { result.current.onSync(); });
  await waitFor(() => expect(result.current.syncStatus).toBe("error"));
});

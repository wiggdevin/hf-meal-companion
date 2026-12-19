// @vitest-environment jsdom
/** `useShoppingExtras`: saved stores, legacy import, stale order reread, and section-move guard. */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Aisle } from "@/lib/foods/aisle";
import type { SavedStore } from "@/lib/shopping/saved-stores";

const client = vi.hoisted(() => ({ load: vi.fn(), imp: vi.fn(), patch: vi.fn(), loadOverrides: vi.fn(), writeOverride: vi.fn() }));
vi.mock("@/lib/shopping/price-book-client", () => ({
  loadPriceBook: vi.fn(async () => ({ status: "ready", quotes: [] })),
  loadOverrides: client.loadOverrides, writeOverride: client.writeOverride, saveQuote: vi.fn(), deleteQuote: vi.fn(),
}));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()),
  loadStores: client.load, importStores: client.imp, patchStore: client.patch,
}));
import { useShoppingExtras } from "@/components/shopping/useShoppingExtras";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { saveStore, StoreRequestFailed } from "@/lib/shopping/stores-client";
import { errOf, held, jsonRes, mkStore } from "./_s3_ui";

const KEY = "shopping-picked-stores:u1";
const owner = { userId: "u1", epoch: 1 };
const setPicks = (v: unknown) => window.localStorage.setItem(KEY, JSON.stringify(v));
beforeEach(() => {
  window.localStorage.clear(); client.load.mockReset().mockResolvedValue([]);
  client.imp.mockReset(); client.patch.mockReset();
  client.loadOverrides.mockReset().mockResolvedValue(new Map()); client.writeOverride.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { window.localStorage.clear(); vi.unstubAllGlobals(); unbindAccount(); });

describe("useShoppingExtras", () => {
  it("loads sorted stores, imports once, retains picks on null/cap 409, and rereads on stale_store", async () => {
    client.load.mockResolvedValue([mkStore("b", "Birch"), mkStore("a", "Alder")]);
    const sorted = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(sorted.result.current.stores).toHaveLength(2));
    expect([sorted.result.current.stores.map((r) => r.name), client.imp.mock.calls.length]).toEqual([["Alder", "Birch"], 0]);
    setPicks([{ id: "osm:1", name: "Old One" }, "Bare name"]);
    client.load.mockReset().mockResolvedValue([]); client.imp.mockResolvedValue([mkStore("osm:1", "Old One")]);
    const imp = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(imp.result.current.stores).toHaveLength(1));
    expect([client.imp.mock.calls[0], window.localStorage.getItem(KEY)])
      .toEqual([[owner, [{ id: "osm:1", name: "Old One" }, { id: null, name: "Bare name" }]], null]);
    setPicks([{ id: "osm:1", name: "Old One" }]);
    client.load.mockReset().mockResolvedValueOnce([mkStore("z", "Zed")])
      .mockResolvedValueOnce([mkStore("z", "Zed"), mkStore("osm:1", "Old One")]);
    client.imp.mockResolvedValue(null);
    const cap = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(cap.result.current.stores).toHaveLength(2));
    expect([client.load.mock.calls.length, window.localStorage.getItem(KEY) !== null]).toEqual([2, true]);
    client.load.mockReset().mockResolvedValueOnce([mkStore("a", "Alder")])
      .mockResolvedValueOnce([{ ...mkStore("a", "Alder"), aisleOrder: ["frozen"], rev: 2 }]);
    client.patch.mockRejectedValue(new StoreRequestFailed("changed", 409, "stale_store"));
    const stale = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(stale.result.current.stores).toHaveLength(1));
    let failure: unknown;
    await act(async () => {
      failure = await errOf(stale.result.current.editStore({ op: "set_order", placeId: "a", order: ["drinks"], rev: 1 }));
    });
    expect([failure, stale.result.current.stores[0]])
      .toEqual([expect.objectContaining({ code: "stale_store" }), expect.objectContaining({ rev: 2, aisleOrder: ["frozen"] })]);
  });
  it("keeps picks on empty failed import, ignores other-account writes, guards races, and waits for overrides", async () => {
    setPicks([{ id: "osm:1", name: "Old One" }]); client.load.mockResolvedValue([]); client.imp.mockResolvedValue(null);
    const kept = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(client.imp).toHaveBeenCalledTimes(1)); await act(async () => { await Promise.resolve(); });
    expect([window.localStorage.getItem(KEY) !== null, kept.result.current.stores]).toEqual([true, []]); window.localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ store: mkStore("n", "New") })));
    const other = renderHook(() => useShoppingExtras(owner)); await waitFor(() => expect(client.load).toHaveBeenCalled());
    unbindAccount(); const mine = bindAccount("u1");
    await act(async () => {
      await saveStore({ ...owner, epoch: mine.epoch + 99 }, { placeId: "n", name: "New" }).catch(() => undefined);
    });
    expect(other.result.current.stores).toEqual([]);
    const first = held<SavedStore[] | null>();
    client.load.mockReset().mockReturnValueOnce(first.promise).mockResolvedValue([mkStore("n", "New")]);
    const raced = renderHook(() => useShoppingExtras(mine)); await waitFor(() => expect(client.load).toHaveBeenCalledTimes(1));
    await act(async () => { await saveStore(mine, { placeId: "n", name: "New" }); });
    expect(raced.result.current.stores.map((r) => r.placeId)).toEqual(["n"]);
    await act(async () => { first.resolve([]); }); await waitFor(() => expect(client.load).toHaveBeenCalledTimes(2));
    expect(raced.result.current.stores.map((r) => r.placeId)).toEqual(["n"]);
    const ov = held<Map<string, Aisle> | null>(); client.loadOverrides.mockReturnValueOnce(ov.promise);
    const { result } = renderHook(() => useShoppingExtras(mine));
    await waitFor(() => expect(result.current.prices.status).toBe("ready"));
    await expect(result.current.moveSection("Tofu", "protein")).rejects.toThrow("Sections are still loading");
    expect(client.writeOverride).not.toHaveBeenCalled();
    await act(async () => { ov.resolve(new Map([["tofu", "produce" as Aisle]])); });
    await act(async () => { await result.current.moveSection("Tofu", "protein"); });
    expect([client.writeOverride.mock.calls.length, result.current.overrides.get("tofu")]).toEqual([1, "protein"]);
  });
});

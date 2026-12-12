// @vitest-environment jsdom
/**
 * Phase 20 2a (spec D3): the account's saved stores load with Shopping, and the picks an earlier
 * build kept in this browser go up once, at load, so Shop mode sees them even if the build flow
 * never opens. The browser copy is removed only after the server answered 200.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedStore } from "@/lib/shopping/saved-stores";

const client = vi.hoisted(() => ({ load: vi.fn(), imp: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/shopping/price-book-client", () => ({
  loadPriceBook: vi.fn(async () => ({ status: "ready", quotes: [] })),
  loadOverrides: vi.fn(async () => new Map()), writeOverride: vi.fn(), saveQuote: vi.fn(), deleteQuote: vi.fn(),
}));
vi.mock("@/lib/shopping/stores-client", async (original) => ({
  ...(await original<typeof import("@/lib/shopping/stores-client")>()),
  loadStores: client.load, importStores: client.imp, patchStore: client.patch,
}));

import { useShoppingExtras } from "@/components/shopping/useShoppingExtras";
import { saveStore, StoreRequestFailed } from "@/lib/shopping/stores-client";

const KEY = "shopping-picked-stores:u1";
const owner = { userId: "u1", epoch: 1 };
const store = (placeId: string, name: string): SavedStore => ({ placeId, name, lat: null, lon: null,
  aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1 });

beforeEach(() => { window.localStorage.clear(); client.load.mockReset(); client.imp.mockReset(); client.patch.mockReset(); });
afterEach(() => { window.localStorage.clear(); });

describe("saved stores in the Shopping extras", () => {
  it("loads the account's stores in name order", async () => {
    client.load.mockResolvedValue([store("b", "Birch"), store("a", "Alder")]);
    const { result } = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(result.current.stores).toHaveLength(2));
    expect(result.current.stores.map((row) => row.name)).toEqual(["Alder", "Birch"]);
    expect(client.imp).not.toHaveBeenCalled();
  });

  it("imports the browser's picks and removes them only after the server answered", async () => {
    window.localStorage.setItem(KEY, JSON.stringify([{ id: "osm:1", name: "Old One" }, "Bare name"]));
    client.load.mockResolvedValue([]);
    client.imp.mockResolvedValue([store("osm:1", "Old One")]);
    const { result } = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(result.current.stores).toHaveLength(1));
    expect(client.imp).toHaveBeenCalledWith(owner, [{ id: "osm:1", name: "Old One" }, { id: null, name: "Bare name" }]);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("keeps the browser's picks when the import does not answer 200, and tries again next load", async () => {
    window.localStorage.setItem(KEY, JSON.stringify([{ id: "osm:1", name: "Old One" }]));
    client.load.mockResolvedValue([]);
    client.imp.mockResolvedValue(null);
    const { result } = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(client.imp).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(window.localStorage.getItem(KEY)).not.toBeNull();
    expect(result.current.stores).toEqual([]);
  });

  it("shows a store saved elsewhere at once, and not one saved for another account", async () => {
    client.load.mockResolvedValue([]);
    const { result } = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(client.load).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    // The write path emits to every listener; drive it through the real client with a stub fetch.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ store: store("n", "New") }))));
    const { bindAccount, unbindAccount } = await import("@/lib/device/account");
    unbindAccount();
    const mine = bindAccount("u1");
    const other = { ...owner, epoch: mine.epoch + 99 };
    await act(async () => { await saveStore(other, { placeId: "n", name: "New" }).catch(() => undefined); });
    expect(result.current.stores).toEqual([]);
    vi.unstubAllGlobals();
    unbindAccount();
  });

  it("reads the stores again when an order edit is stale, then lets the caller say so", async () => {
    client.load.mockResolvedValueOnce([store("a", "Alder")])
      .mockResolvedValueOnce([{ ...store("a", "Alder"), aisleOrder: ["frozen"], rev: 2 }]);
    client.patch.mockRejectedValue(new StoreRequestFailed("changed", 409, "stale_store"));
    const { result } = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(result.current.stores).toHaveLength(1));
    let failure: unknown;
    await act(async () => {
      failure = await result.current.editStore({ op: "set_order", placeId: "a", order: ["drinks"], rev: 1 })
        .catch((cause: unknown) => cause);
    });
    expect(failure).toMatchObject({ code: "stale_store" });
    expect(result.current.stores[0]).toMatchObject({ rev: 2, aisleOrder: ["frozen"] });
  });

  it("after an import the cap refused, keeps the picks and shows the list the account holds now", async () => {
    window.localStorage.setItem(KEY, JSON.stringify([{ id: "osm:1", name: "Old One" }]));
    client.load.mockResolvedValueOnce([store("z", "Zed")])
      .mockResolvedValueOnce([store("z", "Zed"), store("osm:1", "Old One")]);
    client.imp.mockResolvedValue(null);
    const { result } = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(result.current.stores).toHaveLength(2));
    expect(client.load).toHaveBeenCalledTimes(2);
    expect(window.localStorage.getItem(KEY)).not.toBeNull();
  });

  it("reads the list again when a store was written while the first read was out", async () => {
    let first: (rows: SavedStore[] | null) => void = () => undefined;
    client.load.mockImplementationOnce(() => new Promise<SavedStore[] | null>((resolve) => { first = resolve; }))
      .mockResolvedValue([store("n", "New")]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ store: store("n", "New") }))));
    const { bindAccount, unbindAccount } = await import("@/lib/device/account");
    unbindAccount();
    const mine = bindAccount("u1");
    const { result } = renderHook(() => useShoppingExtras(mine));
    await waitFor(() => expect(client.load).toHaveBeenCalledTimes(1));
    await act(async () => { await saveStore(mine, { placeId: "n", name: "New" }); });
    expect(result.current.stores.map((row) => row.placeId)).toEqual(["n"]);
    // The first read answers from before the save: it must not remove the store.
    await act(async () => { first([]); });
    await waitFor(() => expect(client.load).toHaveBeenCalledTimes(2));
    expect(result.current.stores.map((row) => row.placeId)).toEqual(["n"]);
    vi.unstubAllGlobals();
    unbindAccount();
  });
});

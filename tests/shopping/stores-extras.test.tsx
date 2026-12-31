// @vitest-environment jsdom
/** `useShoppingExtras`: saved stores, stores from an old version, and moving a food to another section. */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Aisle } from "@/lib/foods/aisle";
import type { SavedStore } from "@/lib/shopping/saved-stores";

const client = vi.hoisted(() => ({ load: vi.fn(), imp: vi.fn(), loadOverrides: vi.fn(), writeOverride: vi.fn() }));
vi.mock("@/lib/shopping/price-book-client", () => ({ loadOverrides: client.loadOverrides, writeOverride: client.writeOverride }));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()),
  loadStores: client.load, importStores: client.imp,
}));
const phone = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/lib/shopping/offline/kept", () => ({
  keepCopy: async (h: { userId: string }, what: string, rows: unknown) => { phone.set(`${h.userId} ${what}`, rows); return true; }, keptRows: async () => null,
}));
import { useShoppingExtras } from "@/components/shopping/useShoppingExtras";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { saveStore } from "@/lib/shopping/stores-client";
import { held, jsonRes, mkStore } from "./_s3_ui";

const KEY = "shopping-picked-stores:u1";
const owner = { userId: "u1", epoch: 1 };
const setPicks = (v: unknown) => window.localStorage.setItem(KEY, JSON.stringify(v));
beforeEach(() => {
  window.localStorage.clear(); phone.clear(); client.load.mockReset().mockResolvedValue([]);
  client.imp.mockReset();
  client.loadOverrides.mockReset().mockResolvedValue(new Map()); client.writeOverride.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { window.localStorage.clear(); vi.unstubAllGlobals(); unbindAccount(); });

describe("saved stores", () => {
  it("come in name order, with nothing to import", async () => {
    client.load.mockResolvedValue([mkStore("b", "Birch"), mkStore("a", "Alder")]);
    const { result } = renderHook(() => useShoppingExtras(owner)); await waitFor(() => expect(result.current.stores).toHaveLength(2));
    expect([result.current.stores.map((r) => r.name), client.imp.mock.calls.length]).toEqual([["Alder", "Birch"], 0]);
  });
  it("take over the stores picked in an old version once, and keep the picks until the server has them", async () => {
    setPicks([{ id: "osm:1", name: "Old One" }, "Bare name"]); client.imp.mockResolvedValue([mkStore("osm:1", "Old One")]);
    const imported = renderHook(() => useShoppingExtras(owner)); await waitFor(() => expect(imported.result.current.stores).toHaveLength(1));
    expect([client.imp.mock.calls, window.localStorage.getItem(KEY)])
      .toEqual([[[owner, [{ id: "osm:1", name: "Old One" }, { id: null, name: "Bare name" }]]], null]);
    setPicks([{ id: "osm:1", name: "Old One" }]); client.imp.mockResolvedValue(null);
    client.load.mockReset().mockResolvedValueOnce([mkStore("z", "Zed")]).mockResolvedValueOnce([mkStore("z", "Zed"), mkStore("osm:1", "Old One")]);
    const refused = renderHook(() => useShoppingExtras(owner)); await waitFor(() => expect(refused.result.current.stores).toHaveLength(2));
    expect([client.load.mock.calls.length, window.localStorage.getItem(KEY) !== null]).toEqual([2, true]);
  });
  it("leave out a store that another account saved, and keep one saved while the first read was on its way", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ store: mkStore("n", "New") }))); const mine = bindAccount("u1");
    const other = renderHook(() => useShoppingExtras(mine)); await waitFor(() => expect(client.load).toHaveBeenCalled());
    await act(async () => { await saveStore({ ...mine, epoch: mine.epoch + 99 }, { placeId: "n", name: "New" }).catch(() => undefined); });
    expect(other.result.current.stores).toEqual([]); other.unmount();
    const first = held<SavedStore[] | null>(); client.load.mockReset().mockReturnValueOnce(first.promise).mockResolvedValue([mkStore("n", "New")]);
    const raced = renderHook(() => useShoppingExtras(mine)); await waitFor(() => expect(client.load).toHaveBeenCalledTimes(1));
    await act(async () => { await saveStore(mine, { placeId: "n", name: "New" }); });
    await act(async () => { first.resolve([]); }); await waitFor(() => expect(client.load).toHaveBeenCalledTimes(2));
    expect(raced.result.current.stores.map((r) => r.placeId)).toEqual(["n"]);
  });
});

it("keeps on this phone what the page shows, also a store that was picked and a food that was moved just now", async () => {
  client.load.mockResolvedValue([mkStore("a", "Alder")]); client.loadOverrides.mockResolvedValue(new Map([["tofu", "produce" as Aisle]]));
  vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ store: mkStore("n", "New") }))); const mine = bindAccount("u1");
  const { result } = renderHook(() => useShoppingExtras(mine)); expect([...phone]).toEqual([]);
  await waitFor(() => expect([...phone]).toHaveLength(2)); await act(async () => { await saveStore(mine, { placeId: "n", name: "New" }); });
  await act(async () => { await result.current.moveSection("Tofu", "protein"); });
  expect([(phone.get("u1 stores") as SavedStore[]).map((s) => s.name), phone.get("u1 sections")]).toEqual([["Alder", "New"], [["tofu", "protein"]]]);
});

describe("moving a food to another section", () => {
  it("waits until the sections are read", async () => {
    const read = held<Map<string, Aisle> | null>(); client.loadOverrides.mockReturnValue(read.promise);
    const { result } = renderHook(() => useShoppingExtras(bindAccount("u1"))); await act(async () => { await Promise.resolve(); });
    await expect(result.current.moveSection("Tofu", "protein")).rejects.toThrow("Sections are still loading");
    expect(client.writeOverride).not.toHaveBeenCalled();
    await act(async () => { read.resolve(new Map([["tofu", "produce" as Aisle]])); });
    await act(async () => { await result.current.moveSection("Tofu", "protein"); });
    expect([client.writeOverride.mock.calls.length, result.current.overrides.get("tofu")]).toEqual([1, "protein"]);
  });
  it("puts it back when it did not save, unless it was moved again meanwhile", async () => {
    client.loadOverrides.mockResolvedValue(new Map([["tofu", "produce" as Aisle]])); const mine = bindAccount("u1");
    const { result } = renderHook(() => useShoppingExtras(mine)); await waitFor(() => expect(result.current.overrides.size).toBe(1));
    const section = () => result.current.overrides.get("tofu"), slow = held<void>(), failed: unknown[] = [];
    const move = (to: Aisle) => act(async () => { void result.current.moveSection("Tofu", to).catch((c: unknown) => { failed[failed.length] = c; }); });
    client.writeOverride.mockReturnValueOnce(slow.promise); await move("protein"); expect(section()).toBe("protein");
    await act(async () => { slow.reject(new Error("offline")); }); expect([section(), failed.length]).toEqual(["produce", 1]);
    const older = held<void>(); client.writeOverride.mockReturnValueOnce(older.promise); await move("protein"); await move("frozen");
    await act(async () => { older.reject(new Error("offline")); }); expect([section(), failed.length]).toEqual(["frozen", 2]);
  });
});

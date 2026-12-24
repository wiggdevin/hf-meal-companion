// @vitest-environment jsdom
/** Build flow's Stores step with account-saved stores (Phase 20 2a, S6). */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaceStore } from "@/lib/shopping/contracts";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { StoresChange } from "@/lib/shopping/stores-client";

const fx = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn(), remove: vi.fn(), listeners: new Set<(c: unknown, e: number) => void>() }));
vi.mock("next/dynamic", () => ({ default: () => function FakeMap({ stores, onToggle }: {
  stores: PlaceStore[]; onToggle: (store: PlaceStore) => void;
}) {
  return <ul>{stores.map((s) => <li key={s.id}><button type="button" onClick={() => onToggle(s)}>{`Pick ${s.name}`}</button></li>)}</ul>;
} }));
vi.mock("@/lib/device/account", () => ({
  AccountChanged: class AccountChanged extends Error {}, currentAccountOrNull: () => ({ userId: "u1", epoch: 1 }),
}));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()),
  loadStores: fx.load, saveStore: fx.save, removeStore: fx.remove,
  onStoresChange: (l: (c: unknown, e: number) => void) => { fx.listeners.add(l); return () => { fx.listeners.delete(l); }; },
}));
import StepStores, { type PlacesPort } from "@/components/shopping/build/StepStores";
import { AccountChanged } from "@/lib/device/account";
import { StoreRequestFailed } from "@/lib/shopping/stores-client";
import { clickBtn, fill, flush, held, mkStore, qBtn, txt } from "./_s3_ui";

const nearby = (id: string, name: string): PlaceStore => ({ id, name, lat: 1, lon: 2, distanceM: 10 });
const emit = (c: StoresChange) => act(async () => { for (const l of [...fx.listeners]) l(c, 1); });
const places: PlacesPort = {
  geocode: async () => ({ status: "ok", place: { lat: 1, lon: 2, label: "Testville" } }),
  stores: async () => ({ status: "ok", stores: [nearby("osm:1", "Alder Market")] }), locate: async () => null,
};
const mount = (over: { picked?: PlaceStore[]; onToggle?: (s: PlaceStore) => void; onNext?: () => void } = {}) => render(
  <StepStores accountId="u1" countryCode="US" picked={over.picked ?? []}
    onToggle={over.onToggle ?? vi.fn()} onNext={over.onNext ?? vi.fn()} onSkip={vi.fn()} places={places} />,
);
const openMap = async () => {
  fill("ZIP code or area", "12345"); await act(async () => { clickBtn("Find stores"); });
  await act(async () => { clickBtn("Yes, show stores"); });
};
beforeEach(() => { window.localStorage.clear(); fx.load.mockReset(); fx.save.mockReset(); fx.remove.mockReset(); fx.listeners.clear(); });
afterEach(cleanup);

describe("the Stores step", () => {
  it("says when a store did not save or could not be removed without a connection", async () => {
    fx.load.mockResolvedValue([mkStore("b", "Birch Foods")]); const onToggle = vi.fn();
    fx.save.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValueOnce(new AccountChanged());
    fx.remove.mockRejectedValue(new TypeError("Failed to fetch"));
    mount({ onToggle }); await flush(); await openMap();
    await act(async () => { clickBtn("Pick Alder Market"); });
    expect([onToggle.mock.calls.length, screen.getByRole("alert").textContent]).toEqual([0, "Alder Market didn't save. Try again."]);
    await act(async () => { clickBtn("Pick Alder Market"); });
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => { clickBtn("Remove Birch Foods"); });
    expect(screen.getByRole("alert").textContent).toBe("Birch Foods wasn't removed. Try again.");
  });
  it("gates Next, saves once before picking, reports cap error, picks saved immediately, and guards races", async () => {
    fx.load.mockResolvedValue([mkStore("a", "Alder Market")]); const onNext = vi.fn();
    mount({ picked: [nearby("a", "Alder Market")], onNext }); await flush();
    clickBtn("Next: save"); expect(onNext).toHaveBeenCalledTimes(1); cleanup();
    fx.load.mockResolvedValue([]); mount(); await flush(); expect(qBtn("Next: save")).toBeNull(); cleanup();
    const save = held<SavedStore>(); fx.load.mockResolvedValue([]); fx.save.mockReturnValue(save.promise);
    const t1 = vi.fn(); mount({ onToggle: t1 }); await flush(); await openMap();
    clickBtn("Pick Alder Market"); clickBtn("Pick Alder Market");
    expect([fx.save.mock.calls.length, t1.mock.calls.length]).toEqual([1, 0]);
    expect(fx.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ placeId: "osm:1" }));
    await act(async () => { save.resolve(mkStore("osm:1", "Alder Market")); });
    expect(t1).toHaveBeenCalledWith(expect.objectContaining({ id: "osm:1" })); cleanup();
    const limitErr = new StoreRequestFailed("You can save up to 12 stores. Remove one to add another.", 409, "store_limit");
    fx.save.mockReset().mockRejectedValue(limitErr); const t2 = vi.fn(); mount({ onToggle: t2 }); await flush(); await openMap();
    await act(async () => { clickBtn("Pick Alder Market"); });
    expect([t2.mock.calls.length, screen.getByRole("alert").textContent]).toEqual([0, expect.stringContaining("up to 12 stores")]);
    cleanup(); fx.save.mockReset(); fx.load.mockResolvedValue([mkStore("osm:1", "Alder Market")]);
    const t3 = vi.fn(); mount({ onToggle: t3 }); await flush(); await openMap(); t3.mockClear();
    clickBtn("Pick Alder Market"); expect([fx.save.mock.calls.length, t3.mock.calls.length]).toEqual([0, 1]); cleanup();
    const f1 = held<SavedStore[]>(); fx.load.mockReset().mockReturnValueOnce(f1.promise).mockResolvedValue([mkStore("n", "New Store")]);
    mount(); await flush(); await emit({ kind: "put", store: mkStore("n", "New Store") });
    await act(async () => { f1.resolve([]); }); await flush();
    expect([fx.load.mock.calls.length, Boolean(txt("New Store"))]).toEqual([2, true]); cleanup();
    const f2 = held<SavedStore[]>(); fx.load.mockReset().mockReturnValueOnce(f2.promise)
      .mockImplementation(async () => { await emit({ kind: "put", store: mkStore("n", "New Store") }); return []; });
    mount(); await flush(); await emit({ kind: "put", store: mkStore("n", "New Store") });
    await act(async () => { f2.resolve([]); }); await flush(); expect(txt("New Store")).toBeTruthy();
  });
});

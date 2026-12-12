// @vitest-environment jsdom
/**
 * The build's Stores step with saved stores (Phase 20 2a, S6): Next shows whenever a store is picked,
 * a search result joins the picks only after the account saved it, and a list read that was in
 * flight when a write happened never undoes that write.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaceStore } from "@/lib/shopping/contracts";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { StoresChange } from "@/lib/shopping/stores-client";

const fx = vi.hoisted(() => ({
  load: vi.fn(), save: vi.fn(), remove: vi.fn(),
  listeners: new Set<(change: unknown, epoch: number) => void>(),
}));
vi.mock("next/dynamic", () => ({ default: () => function FakeMap({ stores, onToggle }: {
  stores: PlaceStore[]; onToggle: (store: PlaceStore) => void;
}) {
  return <ul>{stores.map((store) => <li key={store.id}>
    <button type="button" onClick={() => onToggle(store)}>{`Pick ${store.name}`}</button></li>)}</ul>;
} }));
vi.mock("@/lib/device/account", () => ({
  AccountChanged: class AccountChanged extends Error {},
  currentAccountOrNull: () => ({ userId: "u1", epoch: 1 }),
}));
vi.mock("@/lib/shopping/stores-client", async (original) => ({
  ...(await original<typeof import("@/lib/shopping/stores-client")>()),
  loadStores: fx.load, saveStore: fx.save, removeStore: fx.remove,
  onStoresChange: (listener: (change: unknown, epoch: number) => void) => {
    fx.listeners.add(listener);
    return () => { fx.listeners.delete(listener); };
  },
}));

import StepStores, { type PlacesPort } from "@/components/shopping/build/StepStores";
import { StoreRequestFailed } from "@/lib/shopping/stores-client";

const saved = (placeId: string, name: string): SavedStore => ({ placeId, name, lat: null, lon: null, aisleOrder: null,
  suggestedOrder: null, suggestedAt: null, rev: 1 });
const nearby = (id: string, name: string): PlaceStore => ({ id, name, lat: 1, lon: 2, distanceM: 10 });
const emit = (change: StoresChange) => act(async () => { for (const listener of [...fx.listeners]) listener(change, 1); });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

const places: PlacesPort = {
  geocode: async () => ({ status: "ok", place: { lat: 1, lon: 2, label: "Testville" } }),
  stores: async () => ({ status: "ok", stores: [nearby("osm:1", "Alder Market")] }),
  locate: async () => null,
};

function mount(over: { picked?: PlaceStore[]; onToggle?: (store: PlaceStore) => void; onNext?: () => void } = {}) {
  return render(<StepStores accountId="u1" countryCode="US" picked={over.picked ?? []}
    onToggle={over.onToggle ?? vi.fn()} onNext={over.onNext ?? vi.fn()} onSkip={vi.fn()} places={places} />);
}
async function openMap() {
  fireEvent.change(screen.getByLabelText("ZIP code or area"), { target: { value: "12345" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Find stores" })); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Yes, show stores" })); });
}

beforeEach(() => { window.localStorage.clear(); fx.load.mockReset(); fx.save.mockReset(); fx.remove.mockReset(); fx.listeners.clear(); });
afterEach(cleanup);

describe("the Stores step", () => {
  it("offers Next whenever a store is picked, even before any search", async () => {
    fx.load.mockResolvedValue([saved("a", "Alder Market")]);
    const onNext = vi.fn();
    mount({ picked: [nearby("a", "Alder Market")], onNext });
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Next: save" }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("offers no Next with nothing picked", async () => {
    fx.load.mockResolvedValue([]);
    mount();
    await flush();
    expect(screen.queryByRole("button", { name: "Next: save" })).toBeNull();
  });

  it("adds a search result to the picks only after the account saved it", async () => {
    fx.load.mockResolvedValue([]);
    let finish: (store: SavedStore) => void = () => undefined;
    fx.save.mockImplementation(() => new Promise<SavedStore>((resolve) => { finish = resolve; }));
    const onToggle = vi.fn();
    mount({ onToggle });
    await flush();
    await openMap();
    fireEvent.click(screen.getByRole("button", { name: "Pick Alder Market" }));
    expect(fx.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ placeId: "osm:1" }));
    expect(onToggle).not.toHaveBeenCalled();
    // A second tap while the save is out does not start another one.
    fireEvent.click(screen.getByRole("button", { name: "Pick Alder Market" }));
    expect(fx.save).toHaveBeenCalledTimes(1);
    await act(async () => { finish(saved("osm:1", "Alder Market")); });
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: "osm:1" }));
  });

  it("picks nothing and says why when the save fails", async () => {
    fx.load.mockResolvedValue([]);
    fx.save.mockRejectedValue(new StoreRequestFailed("You can save up to 12 stores. Remove one to add another.", 409, "store_limit"));
    const onToggle = vi.fn();
    mount({ onToggle });
    await flush();
    await openMap();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Pick Alder Market" })); });
    expect(onToggle).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("up to 12 stores");
  });

  it("picks an already saved store at once, without a save", async () => {
    fx.load.mockResolvedValue([saved("osm:1", "Alder Market")]);
    const onToggle = vi.fn();
    mount({ onToggle });
    await flush();
    await openMap();
    onToggle.mockClear(); // the map opening picks the stores already saved
    fireEvent.click(screen.getByRole("button", { name: "Pick Alder Market" }));
    expect(fx.save).not.toHaveBeenCalled();
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("reads the list again when a write happened while it was being read", async () => {
    let first: (rows: SavedStore[]) => void = () => undefined;
    fx.load.mockImplementationOnce(() => new Promise<SavedStore[]>((resolve) => { first = resolve; }))
      .mockResolvedValue([saved("n", "New Store")]);
    mount();
    await flush();
    // A save lands before the first read answers, with an answer from before it.
    await emit({ kind: "put", store: saved("n", "New Store") });
    await act(async () => { first([]); });
    await flush();
    expect(fx.load).toHaveBeenCalledTimes(2);
    expect(screen.getByText("New Store")).toBeTruthy();
  });

  it("keeps a written store when a late read cannot be repeated cleanly", async () => {
    let first: (rows: SavedStore[]) => void = () => undefined;
    fx.load.mockImplementationOnce(() => new Promise<SavedStore[]>((resolve) => { first = resolve; }))
      .mockImplementation(async () => { await emit({ kind: "put", store: saved("n", "New Store") }); return []; });
    mount();
    await flush();
    await emit({ kind: "put", store: saved("n", "New Store") });
    await act(async () => { first([]); });
    await flush();
    expect(screen.getByText("New Store")).toBeTruthy();
  });
});

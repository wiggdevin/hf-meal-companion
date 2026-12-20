// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaceStore } from "@/lib/shopping/contracts";
const leaflet = vi.hoisted(() => {
  const markers: { options: Record<string, unknown>; handlers: Record<string, () => void>; icon: { options: { html: string } } }[] = [];
  const map = { invalidateSize: vi.fn(), remove: vi.fn(), fitBounds: vi.fn(), dragging: { enable: vi.fn(), disable: vi.fn() } };
  const api = {
    map: vi.fn(() => map), tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
    divIcon: vi.fn((options: { html: string }) => ({ options })), latLngBounds: vi.fn(() => ({ pad: () => ({}) })),
    marker: vi.fn((_ll: [number, number], options: Record<string, unknown>) => {
      const m = { options, handlers: {} as Record<string, () => void>, icon: options.icon as { options: { html: string } },
        addTo() { return m; }, on(n: string, fn: () => void) { m.handlers[n] = fn; return m; },
        setIcon(icon: { options: { html: string } }) { m.icon = icon; }, remove: vi.fn() };
      markers.push(m); return m;
    }),
  };
  return { api, map, markers };
});
vi.mock("leaflet", () => ({ default: leaflet.api }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()),
  loadStores: vi.fn(async () => []), saveStore: vi.fn(async () => { throw new Error("unset"); }), removeStore: vi.fn(async () => undefined),
}));
import StoreMap, { ATTRIBUTION, TILE_URL, TWO_FINGER_HINT } from "./StoreMap";
import StepStores, { type PlacesPort } from "./build/StepStores";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { saveStore, removeStore, loadStores, StoreRequestFailed } from "@/lib/shopping/stores-client";
import type { SavedStore } from "@/lib/shopping/saved-stores";
const saved = (placeId: string, name: string): SavedStore =>
  ({ placeId, name, lat: 1, lon: 2, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1 });
const stores: PlaceStore[] = Array.from({ length: 7 }, (_, i) =>
  ({ id: `s${i + 1}`, name: `Store ${i + 1}`, lat: 37.76 + (i + 1) / 1000, lon: -122.42, distanceM: 300 * (i + 1) }));
const center = { lat: 37.76, lon: -122.42 };
const tap = (n: string | RegExp) => fireEvent.click(screen.getByRole("button", { name: n }));
const actTap = (n: string | RegExp) => act(async () => { tap(n); });
const zip = (v: string) => fireEvent.change(screen.getByLabelText("ZIP code or area"), { target: { value: v } });
const txt = (s: string | RegExp) => expect(screen.getByText(s)).toBeTruthy();
const places = (over: Partial<PlacesPort> = {}): PlacesPort => ({
  geocode: vi.fn(async () => ({ status: "ok" as const, place: { ...center, label: "Mission District, San Francisco" } })),
  stores: vi.fn(async () => ({ status: "ok" as const, stores: stores.slice(0, 2) })), locate: vi.fn(async () => center), ...over,
});
const mount = (id: string, port: PlacesPort, over: Partial<Parameters<typeof StepStores>[0]> = {}) =>
  render(<StepStores accountId={id} countryCode="US" picked={[]} onToggle={() => {}} onNext={() => {}}
    onSkip={() => {}} places={port} {...over} />);
const openMap = async (id: string, port: PlacesPort, over: Partial<Parameters<typeof StepStores>[0]> = {}) => {
  const v = mount(id, port, over); zip("94110"); await actTap("Find stores"); await actTap("Yes, show stores"); return v;
};
const reset = () => { cleanup(); leaflet.markers.length = 0; vi.clearAllMocks(); unbindAccount(); };
beforeEach(() => { leaflet.markers.length = 0; vi.clearAllMocks(); });
afterEach(() => { reset(); delete (window as { ontouchstart?: unknown }).ontouchstart; });
describe("StoreMap", () => {
  it("uses OSM tiles/attribution, mirrors rows with markers, and caps picks at 5", () => {
    const onToggle = vi.fn();
    render(<StoreMap center={center} stores={stores.slice(0, 3)} pickedIds={["s2"]} onToggle={onToggle} />);
    expect([ATTRIBUTION, TILE_URL]).toEqual(["© OpenStreetMap contributors", "https://tile.openstreetmap.org/{z}/{x}/{y}.png"]);
    txt(ATTRIBUTION);
    expect(leaflet.api.tileLayer).toHaveBeenCalledWith(TILE_URL, expect.objectContaining({ minZoom: 12, maxZoom: 17 }));
    const rows = screen.getAllByRole("button", { pressed: undefined }).filter((r) => r.closest("ul"));
    expect(rows.map((r) => r.textContent)).toEqual(["Store 1300 m", "✓Store 2600 m", "Store 3900 m"]);
    expect(leaflet.markers.map((m) => m.options.title)).toEqual(["Store 1", "Store 2", "Store 3"]);
    expect(leaflet.markers.map((m) => m.icon.options.html.includes("✓"))).toEqual([false, true, false]);
    expect(leaflet.api.divIcon).toHaveBeenCalledWith(expect.objectContaining({ iconSize: [44, 44] }));
    fireEvent.click(rows[0]); act(() => { leaflet.markers[2].handlers.click(); });
    expect(onToggle.mock.calls.map(([r]) => r.id)).toEqual(["s1", "s3"]);
    reset();
    const capped = vi.fn();
    render(<StoreMap center={center} stores={stores} pickedIds={["s1", "s2", "s3", "s4", "s5"]} onToggle={capped} />);
    expect((screen.getByRole("button", { name: /Store 6/ }) as HTMLButtonElement).disabled).toBe(true);
    act(() => { leaflet.markers[5].handlers.click(); });
    expect(capped).not.toHaveBeenCalled(); txt(/5 of 5 picked/);
  });
  it("resizes map and requires two fingers on touch screens", async () => {
    (window as { ontouchstart?: unknown }).ontouchstart = null;
    render(<StoreMap center={center} stores={stores} pickedIds={[]} onToggle={() => {}} />);
    await waitFor(() => expect(leaflet.map.invalidateSize).toHaveBeenCalled(), { timeout: 2000 });
    const before = leaflet.map.invalidateSize.mock.calls.length;
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(leaflet.map.invalidateSize.mock.calls.length).toBe(before + 1);
    expect(leaflet.api.map).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ dragging: false, touchZoom: true }));
    txt(`${TWO_FINGER_HINT}.`);
    fireEvent.touchStart(screen.getByRole("application"), { touches: [{ clientX: 1, clientY: 1 }, { clientX: 2, clientY: 2 }] });
    expect(leaflet.map.dragging.enable).toHaveBeenCalled();
  });
});
describe("StepStores", () => {
  it("locates only on tap, confirms geocode before loading stores, and handles unavailable search", async () => {
    const loc = places(); mount("u1", loc); expect(loc.locate).not.toHaveBeenCalled();
    await actTap("Use my location");
    expect([loc.locate, loc.stores].map((fn) => (fn as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 0]);
    txt("Near your location. Is this right?"); reset();
    window.localStorage.setItem("shopping-location:u1", "94110");
    const geo = places(); mount("u1", geo);
    expect((screen.getByLabelText("ZIP code or area") as HTMLInputElement).value).toBe("94110");
    await actTap("Find stores"); expect(geo.geocode).toHaveBeenCalledWith("94110", "US");
    txt("Near Mission District, San Francisco. Is this right?"); expect(geo.stores).not.toHaveBeenCalled();
    await actTap("Yes, show stores"); expect(geo.stores).toHaveBeenCalledWith(37.76, -122.42);
    expect(await screen.findByText(ATTRIBUTION)).toBeTruthy(); reset();
    const onSkip = vi.fn();
    const down = places({ geocode: vi.fn(async () => ({ status: "unavailable" as const })) });
    mount("u2", down, { countryCode: null, onSkip }); zip("D02"); await actTap("Find stores");
    expect(down.geocode).not.toHaveBeenCalled(); txt("Pick your country first.");
    tap("IE"); await actTap("Find stores");
    txt("Store search isn't available right now. You can skip this step.");
    tap("Skip"); expect(onSkip).toHaveBeenCalled();
  });
  it("saves/removes stores on account, enforces 12-store limit, and re-picks saved hits", async () => {
    bindAccount("u3"); vi.mocked(saveStore).mockResolvedValueOnce(saved("s1", "Store 1"));
    const onToggle = vi.fn(); await openMap("u3", places(), { onToggle });
    fireEvent.click(await screen.findByRole("button", { name: /Store 1/ }));
    await waitFor(() => expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" })));
    expect(saveStore).toHaveBeenCalledWith(expect.anything(), { placeId: "s1", name: "Store 1", lat: expect.any(Number), lon: -122.42 });
    expect(window.localStorage.getItem("shopping-picked-stores:u3")).toBeNull(); reset();
    bindAccount("u7");
    const msg = "You can save up to 12 stores. Remove one to add another.";
    vi.mocked(saveStore).mockRejectedValueOnce(new StoreRequestFailed(msg, 409, "store_limit"));
    const limitToggle = vi.fn(); await openMap("u7", places(), { onToggle: limitToggle });
    fireEvent.click(await screen.findByRole("button", { name: /Store 1/ }));
    expect(await screen.findByText(msg)).toBeTruthy(); expect(limitToggle).not.toHaveBeenCalled(); reset();
    bindAccount("u6"); vi.mocked(loadStores).mockResolvedValueOnce([saved("a", "Alder Market"), saved("b", "Birch Grocer")]);
    const savedToggle = vi.fn(); mount("u6", places(), { onToggle: savedToggle });
    expect(await screen.findByText("Your stores (2 of 12)")).toBeTruthy();
    tap("Alder Market"); expect(savedToggle).toHaveBeenCalledWith(expect.objectContaining({ id: "a", name: "Alder Market" }));
    tap("Remove Birch Grocer"); expect(removeStore).toHaveBeenCalledWith(expect.anything(), "b"); reset();
    bindAccount("u8"); vi.mocked(loadStores).mockResolvedValueOnce([saved("s1", "Store 1")]);
    const reToggle = vi.fn(); mount("u8", places(), { onToggle: reToggle });
    await screen.findByText("Your stores (1 of 12)"); zip("94110");
    await actTap("Find stores"); await actTap("Yes, show stores");
    expect(reToggle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "s1" }));
  });
  it("ignores late store and geocode responses after unmount", async () => {
    bindAccount("u4"); vi.mocked(loadStores).mockResolvedValueOnce([saved("s1", "Store 1")]);
    const onToggle = vi.fn(); let ansS!: (v: { status: "ok"; stores: PlaceStore[] }) => void;
    const sv = await openMap("u4", places({ stores: vi.fn(() => new Promise<{ status: "ok"; stores: PlaceStore[] }>((r) => { ansS = r; })) }), { onToggle });
    sv.unmount(); await act(async () => { ansS({ status: "ok", stores }); }); expect(onToggle).not.toHaveBeenCalled();
    let ansG!: (v: { status: "ok"; place: { lat: number; lon: number; label: string } }) => void;
    const gv = mount("u5", places({ geocode: vi.fn(() => new Promise((r) => { ansG = r; })) as PlacesPort["geocode"] }));
    zip("10001"); await actTap("Find stores"); gv.unmount();
    await act(async () => { ansG({ status: "ok", place: { lat: 40.75, lon: -73.99, label: "Chelsea" } }); });
    expect(window.localStorage.getItem("shopping-build-area:u5")).toBeNull();
  });
});

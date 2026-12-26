// @vitest-environment jsdom
/** The store map, on the real map library: jsdom has no layout, so only pins, names, moves and picks are checked. */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import L from "leaflet";
import { Component, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaceStore } from "@/lib/shopping/contracts";
import StoreMap, { ATTRIBUTION, TILE_URL, type StoreMapProps } from "./StoreMap";

vi.mock("leaflet/dist/leaflet.css", () => ({}));
// The app builds with this version of next/dynamic: a file that does not load throws in the page.
vi.mock("next/dynamic", async () => ({ default: (await import("next/dist/shared/lib/app-dynamic")).default }));

const center = { lat: 37.76, lon: -122.42 };
const stores: PlaceStore[] = Array.from({ length: 12 }, (_, i) =>
  ({ id: `s${i + 1}`, name: `Store ${i + 1}`, lat: 37.76 + (i + 1) / 1000, lon: -122.42, distanceM: 300 * (i + 1) }));
const at = (over: Partial<StoreMapProps> = {}) =>
  <StoreMap center={center} stores={stores.slice(0, 3)} mainId="s1" secondId="s2" onPick={vi.fn()} {...over} />;
const pins = () => screen.getAllByRole("button").map((el) => [el.title, el.textContent]);
const pin = (name: string) => screen.getByRole("button", { name });
const view = () => vi.mocked(L.map).mock.results[0].value as L.Map;

beforeEach(() => { vi.spyOn(L, "map"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); delete (window as { ontouchstart?: unknown }).ontouchstart; });

describe("StoreMap", () => {
  it("shows every store as a named button and ranks the main one 1 and the backup 2", () => {
    const tiles = vi.spyOn(L, "tileLayer"), map = render(at());
    expect([ATTRIBUTION, TILE_URL]).toEqual(["© OpenStreetMap contributors", "https://tile.openstreetmap.org/{z}/{x}/{y}.png"]);
    expect(tiles).toHaveBeenCalledWith(TILE_URL, expect.objectContaining({ maxZoom: 17 }));
    expect(screen.getByRole("link", { name: ATTRIBUTION }).getAttribute("href")).toBe("https://www.openstreetmap.org/copyright");
    expect(screen.getByRole("application", { name: "Map of stores nearby" })).toBeTruthy();
    expect(pins()).toEqual([["Store 1", "1"], ["Store 2", "2"], ["Store 3", ""]]);
    map.rerender(at({ stores: stores.slice(1, 4), mainId: "s4", secondId: null }));
    expect(pins()).toEqual([["Store 2", ""], ["Store 3", ""], ["Store 4", "1"]]);
    map.unmount();
    expect(L.map).toHaveBeenCalledTimes(1);
  });

  it("picks the tapped store, with the newest handler, and keeps the focus on its pin", () => {
    const old = vi.fn(), pick = vi.fn(), map = render(at({ onPick: old }));
    map.rerender(at({ onPick: pick }));
    const third = pin("Store 3");
    third.focus(); fireEvent.click(third);
    expect([old.mock.calls.length, pick.mock.calls]).toEqual([0, [[stores[2]]]]);
    map.rerender(at({ onPick: pick, mainId: "s3" }));
    expect([document.activeElement === pin("Store 3"), pin("Store 3").textContent]).toEqual([true, "1"]);
  });

  it("picks a store with the keyboard: Tab reaches the pin and Enter picks it", () => {
    const pick = vi.fn(); render(at({ onPick: pick }));
    const third = pin("Store 3");
    expect(third.tabIndex).toBe(0);
    third.focus();
    const enter = { key: "Enter", code: "Enter", keyCode: 13, charCode: 13 };
    fireEvent.keyDown(third, enter); fireEvent.keyPress(third, enter); fireEvent.keyUp(third, enter);
    expect(pick.mock.calls).toEqual([[stores[2]]]);
  });

  it("opens on the closest stores and the two picks, not on every store of the area", () => {
    const fit = vi.spyOn(L, "latLngBounds");
    render(at({ stores: [...stores].reverse(), mainId: "s1", secondId: "s12" }));
    const shown = fit.mock.calls[0][0] as unknown as [number, number][];
    expect(shown[0]).toEqual([center.lat, center.lon]);
    expect(shown.slice(1).map(([lat]) => stores.find((s) => s.lat === lat)!.id))
      .toEqual(["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s12"]);
  });

  it("follows a resize, and moves with two fingers only on a touch screen", async () => {
    (window as { ontouchstart?: unknown }).ontouchstart = null;
    render(at());
    const sized = vi.spyOn(view(), "invalidateSize"), box = screen.getByRole("application");
    await waitFor(() => expect(sized).toHaveBeenCalled());
    const before = sized.mock.calls.length;
    fireEvent(window, new Event("resize"));
    expect(sized.mock.calls.length).toBe(before + 1);
    expect(view().dragging.enabled()).toBe(false);
    const finger = (x: number) => ({ clientX: x, clientY: x });
    fireEvent.touchMove(box, { touches: [finger(1)] });
    expect(view().dragging.enabled()).toBe(false);
    fireEvent.touchMove(box, { touches: [finger(1), finger(2)] });
    expect(view().dragging.enabled()).toBe(true);
    fireEvent.touchEnd(box, { touches: [finger(1)] });
    expect(view().dragging.enabled()).toBe(false);
  });
});

class Page extends Component<{ children: ReactNode }, { crashed: boolean }> {
  state = { crashed: false };
  static getDerivedStateFromError() { return { crashed: true }; }
  render() { return this.state.crashed ? <p>The whole page crashed</p> : this.props.children; }
}

describe("the store step when the map cannot be shown", () => {
  afterEach(() => { vi.doUnmock("./StoreMap"); vi.resetModules(); });
  it.each([
    ["the map library does not start", () => { vi.mocked(L.map).mockImplementation(() => { throw new Error("no map"); }); }],
    ["the map file does not load", () => { vi.resetModules(); vi.doMock("./StoreMap", () => { throw new Error("Failed to fetch"); }); }],
  ])("still picks a store from the list when %s", async (_case, fail) => {
    vi.spyOn(console, "error").mockImplementation(() => {}); fail();
    const { default: StepStore } = await import("./flow/StepStore"), onPick = vi.fn(), [main, ...others] = stores.slice(0, 3);
    render(<Page><StepStore phase={{ kind: "map", near: "you", center, stores: [main, ...others] }} trip={{ main, second: null, others }}
      saved={[]} country="US" area="" full={false} gone={null} busy={false} split={null} onPick={onPick} onLocate={vi.fn()} onFind={vi.fn()} onAsk={vi.fn()} onForget={vi.fn()} newFoods askCountry={false} onRetry={vi.fn()} /></Page>);
    await waitFor(() => expect(screen.queryByText("Loading the map…")).toBeNull());
    expect(screen.queryByText("The whole page crashed")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Other stores/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Store 2/ }));
    expect(onPick).toHaveBeenCalledWith("s2");
  });
});

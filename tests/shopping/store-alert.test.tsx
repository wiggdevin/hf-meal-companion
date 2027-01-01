// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import StoreAlert from "@/components/health-week/StoreAlert";

const load = vi.hoisted(() => vi.fn());
vi.mock("@/lib/shopping/stores-client", () => ({ loadStores: load, onStoresChange: () => () => {} }));
const period = vi.hoisted(() => ({ id: "list", startDate: "2026-12-01", endDate: "2026-12-07" }));
vi.mock("@/lib/shopping-client", () => ({
  listShoppingPeriods: async () => [period],
  getShoppingPeriod: async () => ({ period, lines: [
    { checked: false, buyGrams: 100, storePlaceId: "shop" },
    { checked: true, buyGrams: 100 },
    { checked: false, buyGrams: 100, storePlaceId: "other" },
    { checked: false, buyGrams: 0 },
  ] }),
}));
afterEach(() => { cleanup(); unbindAccount(); vi.restoreAllMocks(); vi.unstubAllGlobals(); load.mockReset(); });
function setup() {
  const account = bindAccount("one");
  const watchPosition = vi.fn((_f: PositionCallback) => 55), clearWatch = vi.fn();
  vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), { geolocation: { watchPosition, clearWatch } }));
  load.mockResolvedValue([{ name: "Market", placeId: "shop", lat: 40.71, lon: -74.01 }]);
  const view = render(<StoreAlert account={account} today="2026-12-01" pendingSupplements={["One test item"]} />);
  const start = () => fireEvent.click(screen.getByRole("button", { name: /Use location/ }));
  const report = (latitude: number, accuracy: number) => act(() => {
    watchPosition.mock.calls[0][0]({ coords: { latitude, longitude: -74.01, accuracy } } as GeolocationPosition);
  });
  return { watchPosition, clearWatch, start, report, view };
}

it("requests location only for this trip and stops after the first accurate nearby result", async () => {
  const { watchPosition, clearWatch, start, report } = setup();
  expect(load).not.toHaveBeenCalled();
  expect(watchPosition).not.toHaveBeenCalled();
  start();
  await waitFor(() => expect(watchPosition).toHaveBeenCalledOnce());
  report(40.71, 500);
  report(41, 50);
  expect(screen.queryByText(/Near Market/)).toBeNull();
  expect(screen.queryByText(/One test item/)).toBeNull();
  report(40.71, 30);
  expect(screen.getByText(/Near Market/)).toBeTruthy();
  expect(screen.getByText(/1 unchecked item/)).toBeTruthy();
  expect(screen.getByText(/One test item/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Review supplement list" }).getAttribute("href")).toBe("/routine#supplements");
  expect(clearWatch).toHaveBeenCalledWith(55);
});

it.each(["unmount", "cancel", "hide", "switch"])("stops and ignores late fixes on %s", async (mode) => {
  const { watchPosition, clearWatch, start, report, view } = setup();
  start();
  await waitFor(() => expect(watchPosition).toHaveBeenCalledOnce());
  if (mode === "unmount") view.unmount();
  if (mode === "cancel") fireEvent.click(screen.getByRole("button", { name: "Stop checking" }));
  if (mode === "switch") act(() => { bindAccount("two"); });
  if (mode === "hide") {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  }
  expect(clearWatch).toHaveBeenCalledWith(55);
  report(40.71, 30);
  expect(screen.queryByText(/Near Market/)).toBeNull();
});

it("doesn’t start a location watch without a usable saved store", async () => {
  const { watchPosition, start } = setup();
  load.mockResolvedValue([{ name: "Market", lat: null, lon: null }]);
  start();
  expect(await screen.findByText(/Save a store/)).toBeTruthy();
  expect(watchPosition).not.toHaveBeenCalled();
});

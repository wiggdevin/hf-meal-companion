// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import StoreAlert, { ScheduledPickup } from "@/components/health-week/StoreAlert";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reminders/request", () => ({ remindersRequest: request }));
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
afterEach(() => { cleanup(); unbindAccount(); vi.restoreAllMocks(); vi.unstubAllGlobals(); load.mockReset(); request.mockReset(); });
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

it("schedules only on request, sends no private item names and avoids duplicate shopping reminders", async () => {
  const account = bindAccount("one");
  request.mockResolvedValueOnce({ key: "k", reminders: [] }).mockResolvedValueOnce({ status: "set" });
  render(<ScheduledPickup account={account} today="2027-01-01" />);
  expect(request).not.toHaveBeenCalled();
  const time = screen.getByLabelText("Local time");
  fireEvent.change(time, { target: { value: "18:30" } });
  fireEvent.submit(time.closest("form")!);
  expect(await screen.findByText(/Scheduled for/)).toBeTruthy();
  const body = { text: "Check your shopping list in Jados.", id: expect.any(String), date: "2027-01-01",
    time: "18:30", days: null, zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  expect(request).toHaveBeenLastCalledWith(account, "", "POST", body);
  request.mockResolvedValueOnce({ key: "k", reminders: [{ ...body, nextAt: "2027-01-01" }] });
  fireEvent.submit(time.closest("form")!);
  expect(await screen.findByText(/already scheduled/)).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(3);
});
it("avoids saving a reminder when delivery is not configured", async () => {
  const account = bindAccount("one");
  request.mockResolvedValueOnce({ key: null, reminders: [] });
  render(<ScheduledPickup account={account} today="2027-01-01" />);
  const time = screen.getByLabelText("Local time");
  fireEvent.change(time, { target: { value: "14:00" } });
  fireEvent.submit(time.closest("form")!);
  expect(await screen.findByText(/can’t send phone reminders/)).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(1);
});
it("never schedules after the account changes during a delivery check", async () => {
  const current = Promise.withResolvers<{ key: string; reminders: [] }>();
  request.mockReturnValueOnce(current.promise);
  render(<ScheduledPickup account={bindAccount("one")} today="2027-01-01" />);
  const time = screen.getByLabelText("Local time");
  fireEvent.change(time, { target: { value: "14:00" } });
  fireEvent.submit(time.closest("form")!);
  act(() => { bindAccount("two"); });
  await act(async () => { current.resolve({ key: "k", reminders: [] }); await current.promise; });
  expect(request).toHaveBeenCalledTimes(1);
});

// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import TodayTour from "./TodayTour";
import TourLayer from "./TourLayer";
import { hasSeenTour } from "./tour-seen";

const { net, account } = vi.hoisted(() => ({ net: { up: false }, account: { userId: "a", epoch: 1 } }));
vi.mock("@/components/tour/AppTour", () => {
  if (!net.up) throw new Error("no connection");
  return { default: () => <div role="dialog" aria-label="Meet JADOS" /> };
});
vi.mock("@/lib/device/account", async (orig) => ({
  ...(await orig<typeof import("@/lib/device/account")>()), currentAccountOrNull: () => account, assertCurrent: () => {},
  onAccountReady: () => () => {}, onAccountGone: () => () => {},
}));
const tour = () => screen.queryByRole("dialog", { name: "Meet JADOS" });
beforeEach(() => {
  net.up = false; localStorage.clear();
  for (const level of ["warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("asks for the overview only when it opens, and closes when it does not load", async () => {
  const onClose = vi.fn(), onShown = vi.fn(), { rerender } = render(<TourLayer opening={null} onShown={onShown} onClose={onClose} />);
  expect(onClose).not.toHaveBeenCalled();
  rerender(<TourLayer opening={{ origin: null, returnFocusTo: null, seq: 1 }} onShown={onShown} onClose={onClose} />);
  await waitFor(() => expect(onClose).toHaveBeenCalledWith("error"));
  expect(onShown).not.toHaveBeenCalled();
});

it("is not seen when it did not load, and opens by itself on the next visit", async () => {
  const visit = () => render(<TodayTour onboardedAt="2026-10-08T12:00:00Z" />), first = visit();
  await waitFor(() => expect(console.warn).toHaveBeenCalledWith("[tour] overview skipped", expect.anything()), { timeout: 3000 });
  expect([tour(), hasSeenTour(account)]).toEqual([null, false]);
  first.unmount(); net.up = true; visit();
  await waitFor(() => expect([Boolean(tour()), hasSeenTour(account)]).toEqual([true, true]), { timeout: 3000 });
});

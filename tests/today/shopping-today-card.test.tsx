// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import ShoppingTodayCard from "@/components/today/ShoppingTodayCard";

const period = { id: "p1", startDate: "2026-09-30", endDate: "2026-10-06", revision: 1 };
const lines = [{ id: "a", name: "Eggs", checked: false }, { id: "b", name: "Rice", checked: true },
  { id: "c", name: "Oat milk", checked: false }];
function serve(periods: unknown[]) {
  const send = vi.fn(async (url: string) => url.startsWith("/api/shopping/periods/p1")
    ? new Response(JSON.stringify({ period, lines }), { status: 200 })
    : new Response(JSON.stringify({ periods }), { status: 200 }));
  vi.stubGlobal("fetch", send);
  return send;
}
// The card reads on account-ready only, so the bound account must be ready.
beforeEach(() => { unbindAccount(); markAccountReady(bindAccount(TEST_USER)); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

it("shows what is still to buy on the list that covers today, linked to Shopping", async () => {
  serve([period]);
  render(<ShoppingTodayCard enabled today="2026-10-02" />);
  expect(await screen.findByText("2 to buy")).toBeTruthy();
  expect(screen.getByText("Eggs, Oat milk")).toBeTruthy();
  expect(screen.getByRole("link").getAttribute("href")).toBe("/foods#shopping");
});

it("reads only the lists that cover today", async () => {
  const send = serve([period]);
  render(<ShoppingTodayCard enabled today="2026-10-02" />);
  await screen.findByText("2 to buy");
  expect(send.mock.calls[0][0]).toBe("/api/shopping/periods?start=2026-10-02&end=2026-10-02");
});

it("stays silent when shopping is off, or no list covers today", async () => {
  const send = serve([]);
  const { container, rerender } = render(<ShoppingTodayCard enabled={false} today="2026-10-02" />);
  expect(send).not.toHaveBeenCalled();
  rerender(<ShoppingTodayCard enabled today="2026-10-02" />);
  await waitFor(() => expect(send).toHaveBeenCalled());
  expect(container.textContent).toBe("");
});

it("reads once on mount, not twice", async () => {
  const send = serve([period]);
  render(<ShoppingTodayCard enabled today="2026-10-02" />);
  await screen.findByText("2 to buy");
  expect(send.mock.calls.filter(([url]) => String(url).startsWith("/api/shopping/periods?"))).toHaveLength(1);
});

it("drops a stale response that lands after a newer read", async () => {
  const gates: Array<(r: Response) => void> = [];
  const send = vi.fn((url: string) => url.startsWith("/api/shopping/periods/p1")
    ? Promise.resolve(new Response(JSON.stringify({ period, lines }), { status: 200 }))
    : new Promise<Response>((resolve) => { gates.push(resolve); }));
  vi.stubGlobal("fetch", send);
  render(<ShoppingTodayCard enabled today="2026-10-02" />);
  await waitFor(() => expect(gates).toHaveLength(1));
  // Returning to the tab starts a second read while the first is still out.
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => expect(gates).toHaveLength(2));
  // Newer read answers: one list. Older read then answers with no list: it must not win.
  gates[1](new Response(JSON.stringify({ periods: [period] }), { status: 200 }));
  expect(await screen.findByText("2 to buy")).toBeTruthy();
  gates[0](new Response(JSON.stringify({ periods: [] }), { status: 200 }));
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.getByText("2 to buy")).toBeTruthy();
});

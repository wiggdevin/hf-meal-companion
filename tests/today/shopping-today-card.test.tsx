// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import ShoppingTodayCard, { openShoppingItems } from "@/components/today/ShoppingTodayCard";

const period = { id: "p1", startDate: "2026-09-30", endDate: "2026-10-06", revision: 1 };
const lines = [
  { id: "a", name: "Eggs", checked: false }, { id: "b", name: "Rice", checked: true },
  { id: "c", name: "Oat milk", checked: false },
];
const serve = (periods: unknown[], body: object = { period, lines }) => {
  const send = vi.fn(async (url: string) => new Response(
    JSON.stringify(url.startsWith("/api/shopping/periods/p1") ? body : { periods }), { status: 200 }));
  vi.stubGlobal("fetch", send);
  return send;
};

beforeEach(() => { unbindAccount(); markAccountReady(bindAccount(TEST_USER)); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

it("shows to buy items linked to /shop, queries today once, and stays silent when off or no list", async () => {
  const send = serve([period]);
  render(<ShoppingTodayCard enabled today="2026-10-02" />);
  expect(await screen.findByText("2 to buy")).toBeTruthy();
  expect(screen.getByText("Eggs, Oat milk")).toBeTruthy();
  expect(screen.getByRole("link").getAttribute("href")).toBe("/shop");
  expect(send.mock.calls.filter(([u]) => String(u).startsWith("/api/shopping/periods?")).map(([u]) => u))
    .toEqual(["/api/shopping/periods?start=2026-10-02&end=2026-10-02"]);
  cleanup();
  const empty = serve([]);
  const { container, rerender } = render(<ShoppingTodayCard enabled={false} today="2026-10-02" />);
  expect(empty).not.toHaveBeenCalled();
  rerender(<ShoppingTodayCard enabled today="2026-10-02" />);
  await waitFor(() => expect(empty).toHaveBeenCalled());
  expect(container.textContent).toBe("");
});

it("drops a stale response that lands after a newer read", async () => {
  const gates: Array<(r: Response) => void> = [];
  vi.stubGlobal("fetch", vi.fn((url: string) => url.startsWith("/api/shopping/periods/p1")
    ? Promise.resolve(new Response(JSON.stringify({ period, lines }), { status: 200 }))
    : new Promise<Response>((r) => { gates.push(r); })));
  render(<ShoppingTodayCard enabled today="2026-10-02" />);
  await waitFor(() => expect(gates).toHaveLength(1));
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => expect(gates).toHaveLength(2));
  gates[1](new Response(JSON.stringify({ periods: [period] }), { status: 200 }));
  expect(await screen.findByText("2 to buy")).toBeTruthy();
  gates[0](new Response(JSON.stringify({ periods: [] }), { status: 200 }));
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.getByText("2 to buy")).toBeTruthy();
});

it("leaves out a monthly plan item whose current week is ticked", async () => {
  const monthly = { ...period, startDate: "2026-10-01", endDate: "2026-10-28" };
  serve([monthly], {
    period: monthly,
    lines: [{ id: "a", name: "Eggs", checked: false }, { id: "b", name: "Rice", checked: false }],
    purchaseWindows: [
      { id: "w1", lineId: "a", windowStartDate: "2026-10-01", windowEndDate: "2026-10-07", checked: false },
      { id: "w2", lineId: "a", windowStartDate: "2026-10-08", windowEndDate: "2026-10-14", checked: true },
    ],
  });
  expect((await openShoppingItems("2026-10-09")).map((l) => l.name)).toEqual(["Rice"]);
  expect((await openShoppingItems("2026-10-03")).map((l) => l.name)).toEqual(["Eggs", "Rice"]);
});

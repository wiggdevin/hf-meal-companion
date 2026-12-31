// @vitest-environment jsdom
/** Log weight on the Body screen: the coach's entry and writer, shown at once, also offline, and taken back by Undo. */
import "fake-indexeddb/auto";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BodyDashboard from "@/components/BodyDashboard";
import { accountHandle } from "@/lib/device/account";
import { writeCachedDaily } from "@/lib/health-client";
import { isoDate, useBodyDashboard } from "@/lib/health/body-page";
import type { DailyHealthRow } from "@/lib/health/contract";
import { __resetWeighInDrain, readPendingWeighIns } from "@/lib/health/weigh-in-client";
import { lbToKg } from "@/lib/health/units";
import { __resetStoreCache, defaultStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { clickBtn, goneRole, setOnline, teardownDomTest } from "@/tests/health/_body_harness";
import { dailyRow, jsonRes, lost } from "@/tests/health/_body_fixtures";

vi.mock("@/components/body/LiquidBody", () => ({ default: () => null }));
vi.mock("@/lib/estimator-client", async (load) => ({
  ...await load<typeof import("@/lib/estimator-client")>(), fetchExpenditure: async () => null, fetchProposals: async () => null,
}));

const server = { online: true, steps: null as number | null, weights: new Map<string, number>() };
const week = (): DailyHealthRow[] => Array.from({ length: 15 }, (_, i) => isoDate(i - 14)).map((date) => dailyRow(date, {
  steps: server.steps, ...(server.weights.has(date)
    ? { body_mass_kg: server.weights.get(date)!, provenance: { body_mass: { kind: "manual", end: `${date}T12:00:00Z` } } } : {}),
}));
const serve = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  if (!server.online) return lost();
  const url = new URL(String(input), "http://x");
  if (url.pathname === "/api/health/daily") return jsonRes({ days: week(), sources: [] });
  if (url.pathname !== "/api/health/weigh-in") return jsonRes({}, 404);
  if (init?.method === "DELETE") { server.weights.delete(url.searchParams.get("date")!); return new Response(null, { status: 204 }); }
  const { localDate, lb } = JSON.parse(String(init?.body)) as { localDate: string; lb: number };
  server.weights.set(localDate, lbToKg(lb));
  return jsonRes({ kg: lbToKg(lb), sampleId: "s" });
};
const online = (on: boolean) => { server.online = on; setOnline(on); };

function Body() {
  const { daily, chart } = useBodyDashboard();
  return daily?.response ? <BodyDashboard response={daily.response} chart={chart} fetchedAt={daily.fetchedAt} offline={daily.offline} onOpenSources={() => {}} /> : null;
}
const openEntry = async () => { render(<Body />); fireEvent.click(await screen.findByRole("button", { name: "Log weight" })); };
const box = () => screen.getByLabelText<HTMLInputElement>("Weight in kg");
const typeAndLog = async (text: string) => { fireEvent.change(box(), { target: { value: text } }); await act(async () => { clickBtn("Log"); }); };
const shown = () => screen.getByRole("region", { name: "Weight" }).textContent;
const undoButton = () => screen.findByRole("button", { name: "Undo" }, { timeout: 4_000 });

beforeEach(async () => {
  await resetTestAccount(); window.localStorage.clear(); __resetStoreCache(); __resetWeighInDrain();
  Object.assign(server, { steps: null, weights: new Map() }); online(true);
  vi.stubGlobal("fetch", serve);
  const store = defaultStore(); saveStore({ ...store, settings: { ...store.settings, weightUnit: "kg" } });
});
afterEach(teardownDomTest);

it("logs the first weight from the empty state, and Undo takes it back on the screen", async () => {
  await openEntry();
  expect([Boolean(screen.getByText("No health data yet")), document.activeElement === box()]).toEqual([true, true]);
  await typeAndLog("80,4");
  await waitFor(() => expect(shown()).toMatch(/80\.4 ?kg.*1 of 7 days with data/));
  // The entry outlives the empty state it was opened from.
  const undo = await undoButton();
  goneRole("button", "Your trend"); goneRole("button", "Suggestions");
  await act(async () => { fireEvent.click(undo); });
  await screen.findByText("No health data yet");
  expect(server.weights.size).toBe(0);
});

it("shows a weight logged offline over a copy that ends yesterday, and keeps it for the server", async () => {
  server.steps = 4_000; server.weights.set(isoDate(-2), 81);
  writeCachedDaily(accountHandle(), { days: week().slice(0, -1), sources: [] }); online(false);
  await openEntry(); expect(shown()).toMatch(/81 ?kg/);
  await typeAndLog("79.8");
  await waitFor(() => expect(shown()).toMatch(/−1\.2 kg this week.*79\.8 ?kg.*2 of 7 days with data/));
  expect((await readPendingWeighIns(accountHandle())).map((e) => e.request.localDate)).toEqual([isoDate(0)]);
});

it("offers the entry without a weight this week too, with the coach's limits, and gives the focus back when it closes", async () => {
  server.steps = 4_000; await openEntry(); expect(shown()).toContain("No weight in the last seven days.");
  await typeAndLog("900"); expect(screen.getByRole("alert").textContent).toBe("Enter a weight between 20 and 400 kg.");
  const opener = screen.getByRole("button", { name: "Log weight" });
  clickBtn("Close weigh-in"); expect([document.activeElement, opener.getAttribute("aria-expanded")]).toEqual([opener, "false"]);
  await waitFor(() => expect(screen.queryByLabelText("Weight in kg")).toBeNull());
  fireEvent.click(opener); fireEvent.keyDown(box(), { key: "Escape" }); expect(document.activeElement).toBe(opener);
  expect(server.weights.size).toBe(0);
});

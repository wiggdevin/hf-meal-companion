// @vitest-environment jsdom
/** The range on Body: which days a longer line reads and shows, how a day or a week is asked for, and what stays when the read fails. */
import "fake-indexeddb/auto";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BodyDashboard, { type BodyDashboardProps } from "@/components/BodyDashboard";
import { accountHandle } from "@/lib/device/account";
import { readCachedDaily } from "@/lib/health-client";
import { useBodyDashboard } from "@/lib/health/body-page";
import { linePoints, RANGE_DAYS, rangeDates } from "@/lib/health/body-range";
import { MAX_DAILY_WINDOW_DAYS, type DailyHealthRow } from "@/lib/health/contract";
import type { SleepNight } from "@/lib/health/workouts";
import { MAX_RANGE_DAYS } from "@/lib/server/workouts";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { __resetStoreCache, defaultStore, saveStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { resetTestAccount } from "@/tests/helpers/account";
import { clickBtn, setOnline, teardownDomTest } from "@/tests/health/_body_harness";
import { dailyRow, jsonRes, lost } from "@/tests/health/_body_fixtures";
import { makeEstimate } from "./_fixtures";

vi.mock("@/components/body/LiquidBody", () => ({ default: () => null }));
vi.mock("@/lib/estimator-client", async (load) => ({
  ...await load<typeof import("@/lib/estimator-client")>(), fetchExpenditure: async () => null, fetchProposals: async () => null,
}));

const TODAY = "2026-12-31";
const server = { online: true, status: 200, reads: [] as string[], rows: new Map<string, Partial<DailyHealthRow>>(), nights: new Map<string, number>() };
const span = (from: string, to: string) => { const out = [from]; while (out[out.length - 1] < to) out.push(addDays(out[out.length - 1], 1)); return out; };
const serve = async (input: RequestInfo | URL): Promise<Response> => {
  const url = new URL(String(input), "http://x"), [from, to] = [url.searchParams.get("from")!, url.searchParams.get("to")!];
  server.reads.push(`${url.pathname} ${from}..${to}`);
  if (!server.online) return lost();
  const long = span(from, to).length > 15;
  if (long && server.status !== 200) return jsonRes({}, server.status);
  if (url.pathname === "/api/health/daily") return jsonRes({ days: span(from, to).map((d) => dailyRow(d, server.rows.get(d))), sources: [] });
  if (url.pathname === "/api/health/sleep") return jsonRes({ nights: span(from, to).map((date): SleepNight =>
    ({ date, minutes: server.nights.get(date) ?? null, source: null, hrv: null, rhr: null, readiness: null, manual: null })) });
  return jsonRes({}, 404);
};

function Body(props: Partial<BodyDashboardProps>) {
  const { daily, chart } = useBodyDashboard();
  return daily?.response ? <BodyDashboard {...{ response: daily.response, chart, fetchedAt: daily.fetchedAt, offline: daily.offline, onOpenSources: () => {}, ...props } as BodyDashboardProps} /> : null;
}
const open = async (props: Partial<BodyDashboardProps> = {}) => { render(<Body {...props} />); await screen.findByRole("tablist", { name: "Range" }); server.reads = []; };
const choose = (name: string) => act(async () => { fireEvent.click(screen.getByRole("tab", { name })); });
const card = (name: string) => screen.getByRole("region", { name });
const line = (name: string) => within(card(name)).getByRole("slider");
const said = (name: string) => line(name).getAttribute("aria-valuetext");
/** A tap on the place of one point: the line is 1000 wide. */
const tap = (name: string, index: number, count: number) => {
  line(name).getBoundingClientRect = () => new DOMRect(0, 0, 1000, 44);
  fireEvent.click(line(name), { clientX: (index / (count - 1)) * 1000 });
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 12) });
  await resetTestAccount(); window.localStorage.clear(); __resetStoreCache();
  Object.assign(server, { online: true, status: 200, reads: [], rows: new Map(), nights: new Map() }); setOnline(true);
  vi.stubGlobal("fetch", serve);
  const store = defaultStore(); saveStore({ ...store, settings: { ...store.settings, weightUnit: "kg" } });
  // Steps on every day but Dec 10 and Dec 30, and 1,000 more in the last week.
  for (const d of rangeDates(TODAY, "quarter")) if (d !== "2026-12-10" && d !== "2026-12-30") server.rows.set(d, { steps: d > "2026-12-24" ? 7_000 : 6_000 });
});
afterEach(() => { vi.useRealTimers(); teardownDomTest(); });

describe("the points of a line", () => {
  it("covers no more days than either route takes", () => {
    expect(RANGE_DAYS).toEqual({ week: 7, month: 28, quarter: MAX_DAILY_WINDOW_DAYS });
    expect(RANGE_DAYS.quarter).toBeLessThanOrEqual(MAX_RANGE_DAYS);
  });
  it("draws a day as it is, and 3 months as weeks counted back from today, with a gap where a week has nothing", () => {
    expect(linePoints(["2026-12-30", "2026-12-31"], [45.3, null], "week")).toEqual([
      { date: "2026-12-30", end: "2026-12-30", value: 45.3, known: 1, span: 1 }, { date: "2026-12-31", end: "2026-12-31", value: null, known: 0, span: 1 }]);
    const dates = rangeDates(TODAY, "quarter"), weeks = linePoints(dates, dates.map((d) => d === "2026-10-04" ? 90 : d === "2026-12-26" ? 10 : d === "2026-12-31" ? 21 : null), "quarter");
    expect([weeks.length, weeks[0], weeks[12]]).toEqual([13, { date: "2026-10-03", end: "2026-10-08", value: 90, known: 1, span: 6 },
      { date: "2026-12-25", end: "2026-12-31", value: 16, known: 2, span: 7 }]);
    expect(weeks.slice(1, 12).every((w) => w.value === null && w.known === 0)).toBe(true);
  });
});

describe("the range on Body", () => {
  it("reads a longer range only when it is chosen, and shows it on every line with its first and last date", async () => {
    server.nights.set("2026-12-30", 430).set("2026-12-29", 400).set("2026-12-05", 390);
    for (const [d, kg] of [["2026-12-06", 82], ["2026-12-20", 81], ["2026-12-31", 80.4]] as const) server.rows.set(d, { ...server.rows.get(d), body_mass_kg: kg });
    await open(); expect(server.reads).toEqual([]);
    expect(card("Steps").textContent).toMatch(/7,000 ?stepsThu, Dec 31Dec 25Dec 316 of 7 days with data/);
    await choose("4 weeks"); await screen.findByRole("heading", { name: "Last 4 weeks" });
    expect(server.reads.sort()).toEqual(["/api/health/daily 2026-12-04..2026-12-31", "/api/health/sleep 2026-12-03..2026-12-30"]);
    expect(card("Steps").textContent).toMatch(/Dec 4Dec 3126 of 28 days with data/);
    expect(card("Sleep").textContent).toMatch(/7:10Thu, Dec 31Dec 4Dec 313 of 28 days with data/);
    expect(card("Weight").textContent).toMatch(/−1\.6 kg since Dec 6.*80\.4 ?kg.*Dec 4Dec 313 of 28 days with data/);
    expect(document.body.textContent).not.toMatch(/this week|seven days/i);
    // The copies for offline stay the week's.
    expect([readCachedDaily(accountHandle())!.response.days.length, JSON.stringify(window.localStorage).includes("health_sleep")]).toEqual([15, false]);
  });

  it("names a day and its value at a tap, a slide or an arrow key, and goes back to the newest one", async () => {
    await open(); await choose("4 weeks"); await screen.findByText("Last 4 weeks");
    expect([line("Steps").getAttribute("aria-label"), said("Steps")]).toEqual(["Steps, last 4 weeks", "Thu, Dec 31 · 7,000 steps"]);
    tap("Steps", 5, 28); expect([said("Steps"), document.activeElement]).toEqual(["Wed, Dec 9 · 6,000 steps", line("Steps")]);
    expect(card("Steps").textContent).toMatch(/6,000 ?stepsWed, Dec 9/);
    fireEvent.keyDown(line("Steps"), { key: "ArrowRight" });
    expect([said("Steps"), card("Steps").textContent]).toEqual(["Thu, Dec 10 · no data", expect.stringMatching(/—Thu, Dec 10 · no data.*26 of 28 days/)]);
    expect(card("Steps").querySelector("[data-mark]")?.getAttribute("data-mark")).toBe("6");
    fireEvent.pointerMove(line("Steps"), { clientX: 1000, buttons: 0 }); expect(said("Steps")).toMatch(/Dec 10/);
    fireEvent.pointerMove(line("Steps"), { clientX: 1000, buttons: 1 }); expect(said("Steps")).toMatch(/Dec 31/);
    // A finger that turns out to scroll the page leaves the pick as it was.
    fireEvent.pointerDown(line("Steps"), { clientX: 0 }); fireEvent.pointerMove(line("Steps"), { clientX: 0, buttons: 1 }); expect(said("Steps")).toMatch(/Dec 4/);
    fireEvent.pointerCancel(line("Steps")); expect(said("Steps")).toMatch(/Dec 31/);
    for (const [key, date] of [["Home", "Dec 4"], ["ArrowLeft", "Dec 4"], ["End", "Dec 31"], ["ArrowRight", "Dec 31"]]) {
      fireEvent.keyDown(line("Steps"), { key }); expect(said("Steps"), key).toContain(date);
    }
    fireEvent.keyDown(line("Steps"), { key: "Home" }); fireEvent.blur(line("Steps"));
    expect([card("Steps").querySelector("[data-mark]"), card("Steps").textContent]).toEqual([null, expect.stringMatching(/7,000 ?stepsThu, Dec 31/)]);
  });

  it("draws 3 months as weekly averages, and names a week with the days behind it", async () => {
    server.nights.set("2026-12-24", 400).set("2026-12-25", 440).set("2026-10-02", 300);
    for (const [d, kg] of [["2026-12-20", 85], ["2026-12-28", 84], ["2026-12-31", 82]] as const) server.rows.set(d, { ...server.rows.get(d), body_mass_kg: kg });
    await open(); await choose("3 months"); await screen.findByText("Last 3 months");
    expect(server.reads.sort()).toEqual(["/api/health/daily 2026-10-03..2026-12-31", "/api/health/sleep 2026-10-02..2026-12-30"]);
    expect(card("Steps").textContent).toMatch(/Oct 3Dec 3188 of 90 days with data/);
    screen.getByText("Each point is one week's average. Tap one to see it.");
    tap("Steps", 12, 13); expect(said("Steps")).toBe("Week of Dec 25 · 7,000 steps on average · 6 of 7 days");
    expect(card("Steps").textContent).toMatch(/7,000 ?stepsWeek of Dec 25.*6 of 7 days with data/);
    // The change is between two weigh-ins that were made, as in the 4 weeks, not between two averages.
    expect(card("Weight").textContent).toMatch(/−3 kg since Dec 20.*82 ?kgThu, Dec 31/); expect(said("Weight")).toBe("Week of Dec 25 · 83 kg on average · 2 of 7 days");
    tap("Sleep", 12, 13); expect(said("Sleep")).toBe("Week of Dec 25 · 7 h 00 m on average · 2 of 7 days");
    fireEvent.keyDown(line("Sleep"), { key: "Home" }); expect(said("Sleep")).toBe("Week of Oct 3 · 5 h 00 m on average · 1 of 6 days");
  });

  it.each([["finds no connection", () => { server.online = false; }], ["is refused", () => { server.status = 500; }]])(
    "keeps the week and says so when the read %s, and shows the range once it can be read", async (_, breaks) => {
      await open(); breaks(); await choose("4 weeks");
      const notice = (await screen.findByText("Couldn't read the last 4 weeks")).closest<HTMLElement>("[data-tone]")!;
      expect(notice.textContent).toContain("You still see the last seven days.");
      screen.getByRole("heading", { name: "This week" }); expect(card("Steps").textContent).toMatch(/Dec 25Dec 316 of 7 days/);
      Object.assign(server, { online: true, status: 200 }); clickBtn("Try again"); await screen.findByRole("heading", { name: "Last 4 weeks" });
      await waitFor(() => expect(screen.queryByText("Couldn't read the last 4 weeks")).toBeNull());
      // The next longer one fails too: the 4 weeks stay, and a sync pass that follows reads it.
      breaks(); await choose("3 months"); await screen.findByText("You still see the last 4 weeks."); screen.getByRole("heading", { name: "Last 4 weeks" });
      Object.assign(server, { online: true, status: 200 }); await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
      await screen.findByRole("heading", { name: "Last 3 months" });
    });

  it("reads again when the range that could not be read is tapped once more", async () => {
    await open(); server.online = false; await choose("4 weeks"); await screen.findByText("Couldn't read the last 4 weeks");
    server.online = true; await choose("4 weeks"); await screen.findByRole("heading", { name: "Last 4 weeks" });
    expect(screen.queryByText("Loading the last 4 weeks…")).toBeNull();
  });
  it("drops an answer that comes after another range was chosen", async () => {
    let answer = () => {}; const held = new Promise<void>((done) => { answer = done; });
    await open(); vi.stubGlobal("fetch", async (input: string) => { if (input.includes("from=2026-12-0")) await held; return serve(input); });
    await choose("4 weeks"); screen.getByText("Loading the last 4 weeks…"); screen.getByRole("heading", { name: "This week" });
    await choose("3 months"); await screen.findByRole("heading", { name: "Last 3 months" });
    await act(async () => { answer(); await new Promise((done) => setTimeout(done, 0)); });
    screen.getByRole("heading", { name: "Last 3 months" }); expect(card("Steps").textContent).toMatch(/88 of 90 days/);
  });

  it("offers the longer ranges when only the week is empty", async () => {
    for (const d of span("2026-12-25", TODAY)) server.rows.delete(d);
    await open(); screen.getByText("No health data in the last seven days");
    await choose("4 weeks"); await waitFor(() => expect(card("Steps").textContent).toMatch(/6,000 ?stepsThu, Dec 24.*20 of 28 days/));
  });
  it("offers no range to an account with nothing to show", async () => {
    server.rows.clear(); render(<Body />); await screen.findByText("No health data yet"); expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("puts the weight trend on the same days, and a night without one stays a gap", async () => {
    const trend = Array.from({ length: 30 }, (_, i) => i === 27 ? null : 82 - i * 0.1); // Ends on Dec 30.
    await open({ estimate: { ...makeEstimate("estimating"), localDate: "2026-12-30", phase: "adaptive", weightTrendSeriesKg: trend } });
    const slider = () => screen.getByRole("slider", { name: /^Weight trend in kilograms/ });
    expect([slider().getAttribute("aria-label"), slider().getAttribute("aria-valuetext"), slider().getAttribute("aria-valuemax")])
      .toEqual(["Weight trend in kilograms, last seven days", "Wed, Dec 30 · 79.1 kg", "7"]);
    fireEvent.keyDown(slider(), { key: "ArrowLeft" }); fireEvent.keyDown(slider(), { key: "ArrowLeft" });
    expect(slider().getAttribute("aria-valuetext")).toBe("Mon, Dec 28 · no data");
    await choose("4 weeks"); await screen.findByText("Last 4 weeks"); fireEvent.keyDown(slider(), { key: "Home" });
    expect(slider().getAttribute("aria-valuetext")).toBe("Fri, Dec 4 · 81.7 kg");
  });
});

// @vitest-environment jsdom
/** The advanced report: members see their own numbers, a free account sees what it is and how to get it. */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdvancedReportPage from "@/app/reports/advanced/page";
import { readReport } from "@/components/billing/read-report";
import { ACCOUNT_HEADER, bindAccount, unbindAccount } from "@/lib/device/account";
import type { AdvancedReport, ReportAverage } from "@/lib/server/reports/advanced";
import { todayIso } from "@/lib/settings/date";
import { loadStore, saveStore } from "@/lib/store";
import { TEST_USER } from "@/tests/helpers/account";

const OTHER_USER = "22222222-2222-4222-8222-222222222222";
const route = vi.hoisted(() => vi.fn<(req: Request) => Promise<Response>>());
vi.mock("@/app/api/reports/advanced/route", () => ({ GET: route }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: "sb=session", "x-smc-account": "from-the-browser" }) }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));

const avg = (average: number | null, target: number | null, days: number): ReportAverage => ({ average, target, days });
const none = avg(null, null, 0);
const report: AdvancedReport = {
  version: 1, period: { start: "2027-01-01", end: "2027-01-28" }, previousPeriod: { start: "2026-12-04", end: "2026-12-31" },
  loggedDays: 24,
  macros: {
    kcal: { current: avg(2150, 2200, 20), previous: avg(2300, 2200, 18) }, protein: { current: avg(142, 150, 20), previous: avg(130, 150, 18) },
    carbs: { current: avg(210, 220, 20), previous: avg(210, 220, 18) }, fat: { current: avg(70, 72, 20), previous: none },
  },
  calorieTarget: { days: 20, near: 13, above: 3, below: 4 },
  weeks: ["01", "08", "15", "22"].map((d, i) => ({ start: `2027-01-${d}`, end: `2027-01-${String(Number(d) + 6).padStart(2, "0")}`,
    kcal: i === 3 ? avg(null, null, 2) : avg(2100 + i * 50, 2200, 6), protein: avg(140, 150, 6) })),
  weekdays: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, kcal: avg(2000 + weekday * 40, 2200, 3), protein: avg(140, 150, 3) })),
  weight: { kgPerWeek: -0.32, weighIns: 9 },
};
const empty: AdvancedReport = {
  ...report, loggedDays: 3, calorieTarget: { days: 0, near: 0, above: 0, below: 0 }, weight: null,
  macros: { kcal: { current: avg(null, null, 3), previous: none }, protein: { current: avg(null, null, 3), previous: none },
    carbs: { current: none, previous: none }, fat: { current: none, previous: none } },
  weeks: report.weeks.map((w) => ({ ...w, kcal: none, protein: none })), weekdays: report.weekdays.map((d) => ({ ...d, kcal: none, protein: none })),
};

const say = (status: number, body: unknown) => route.mockImplementation(async () => Response.json(body, { status }));
const open = async () => {
  render(<AdvancedReportPage />);
  await waitFor(() => expect(screen.queryByText("Reading your report…")).toBeNull());
};
/** The card with this heading. */
const card = (name: string) => within(screen.getByRole("heading", { level: 2, name }).closest("section")!);
const text = () => document.body.textContent ?? "";

beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("MEMBERSHIP_ENABLED", "1"); route.mockReset(); bindAccount(TEST_USER);
});
afterEach(() => { cleanup(); unbindAccount(); localStorage.clear(); vi.unstubAllEnvs(); });

describe("a member", () => {
  it("sees the averages beside the target and the period before", async () => {
    say(200, report); await open();
    const day = card("Your average day");
    expect(day.getByText("2,150 kcal")).toBeTruthy();
    expect(day.getByText("Target 2,200 kcal. 150 kcal less than before")).toBeTruthy();
    expect(day.getByText("Target 150 g. 12 g more than before")).toBeTruthy();
    expect(day.getByText("Target 220 g. Same as before")).toBeTruthy();
    expect(day.getByText("Target 72 g. Nothing to compare with yet")).toBeTruthy();
    expect(text()).toContain("Jan 1 to Jan 28, compared with Dec 4 to Dec 31. You logged something on 24 of 28 days.");
    expect(card("Close to your calorie target").getByText("13")).toBeTruthy();
    expect(card("Weight trend").getByText("Down 0.7 lb a week")).toBeTruthy();
  });

  it("asks the route as this account and for the phone's own day", async () => {
    say(200, report); await open();
    expect(route).toHaveBeenCalledTimes(1);
    const req = route.mock.calls[0][0];
    expect(new URL(req.url).searchParams.get("date")).toBe(todayIso());
    expect(req.headers.get(ACCOUNT_HEADER)).toBe(TEST_USER);
    expect(req.headers.get("cookie")).toBe("sb=session");
  });

  it("compares weeks and weekdays, and says when a week has too few days", async () => {
    say(200, report); await open();
    const rows = (name: string) => card(name).getAllByRole("row").slice(1).map((row) => row.textContent);
    expect(rows("Week by week")).toEqual(
      ["Jan 1 to Jan 72,100140 g", "Jan 8 to Jan 142,150140 g", "Jan 15 to Jan 212,200140 g", "Jan 22 to Jan 28Too few days (2)"]);
    expect(rows("By weekday")).toHaveLength(7);
    expect(rows("By weekday")[1]).toBe("Monday2,040140 g");
  });

  it("gets the weight in the account's own unit", async () => {
    const store = loadStore(); saveStore({ ...store, settings: { ...store.settings, weightUnit: "kg" } });
    say(200, report); await open();
    expect(card("Weight trend").getByText("Down 0.3 kg a week")).toBeTruthy();
  });

  it("with too little logged learns what is missing and sees no zero average", async () => {
    say(200, empty); await open();
    expect(text()).toContain("It needs 7 days with complete amounts, and has 3.");
    expect(card("Your average day").getAllByText("–")).toHaveLength(4);
    expect(text()).not.toMatch(/\b0 (kcal|g)\b/);
    expect(card("Weight trend").getByText(/at least four days/)).toBeTruthy();
  });
});

describe("everybody else", () => {
  it("a free account sees what the report is and how to get it, and no numbers", async () => {
    say(403, { error: "membership_required" }); await open();
    expect(card("See the pattern behind your days").getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByRole("link", { name: "See the plans" }).getAttribute("href")).toBe("/pricing");
    expect(screen.queryByRole("heading", { name: "Your average day" })).toBeNull();
    expect(text()).not.toMatch(/[$€£]\s?\d/);
  });

  it.each([
    ["signed out", 401, "Sign in to see your report"],
    ["membership off", 404, "The report is not available right now"],
    ["the membership could not be read", 503, "We could not read your report"],
    ["another account on this device", 409, "We could not read your report"],
  ])("%s", async (_n, status, heading) => {
    say(status, { error: "x", message: "marker@example.com" }); await open();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(heading);
    expect(text()).not.toMatch(/part of the membership|marker@example\.com/);
  });

  it.each([
    ["a route that throws", async () => { throw new Error("marker@example.com"); }],
    ["an answer that is not a report", async () => new Response("<html>marker@example.com", { status: 200 })],
  ])("%s ends in a plain message", async (_n, answer) => {
    route.mockImplementation(answer); await open();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("We could not read your report");
    expect(text()).not.toContain("marker@example.com");
  });

  it("drops a report that arrives after the account changed", async () => {
    let answer = (_res: Response) => {};
    route.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    render(<AdvancedReportPage />);
    await waitFor(() => expect(route).toHaveBeenCalled());
    bindAccount(OTHER_USER); answer(Response.json(report));
    expect(await screen.findByRole("heading", { level: 2, name: "We could not read your report" })).toBeTruthy();
    expect(text()).not.toContain("2,150");
  });

  it("odd arguments reach the route as plain text and nothing else", async () => {
    say(400, {});
    await readReport({ evil: 1 } as never, "2027-01-29&user=x" as never, "yes" as never);
    const url = new URL(route.mock.calls[0][0].url);
    expect([...url.searchParams.keys()]).toEqual(["date"]);
    expect(route.mock.calls[0][0].headers.get(ACCOUNT_HEADER)).toBe("[object Object]");
  });

  it("the page is not there while membership is off or in a preview", () => {
    vi.stubEnv("MEMBERSHIP_ENABLED", ""); expect(() => AdvancedReportPage()).toThrow("NOT_FOUND");
    vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv("VERCEL_ENV", "preview"); expect(() => AdvancedReportPage()).toThrow("NOT_FOUND");
    expect(route).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { OverviewData } from "@/components/today/overview/types";
import { defaultStore } from "@/lib/store";
import type { HealthWindow } from "@/lib/trends/sources";
import type { Macros, Store } from "@/lib/types";
import { healthRow, measuredEntry } from "./fixtures";

const motionState = vi.hoisted(() => ({ reduce: false }));
const health = vi.hoisted(() => ({ value: { status: "ok", rows: [] } as HealthWindow }));
vi.mock("motion/react", async (orig) => ({ ...(await orig<typeof import("motion/react")>()),
  useReducedMotion: () => motionState.reduce }));
vi.mock("@/lib/device/account", async (orig) => ({ ...(await orig<typeof import("@/lib/device/account")>()),
  currentAccountOrNull: () => ({ userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", epoch: 1 }) }));
vi.mock("@/lib/trends/sources", async (orig) => ({ ...(await orig<typeof import("@/lib/trends/sources")>()),
  readHealthWindow: async () => health.value,
  readWaterWindow: async () => new Map([["2026-10-18", 6]]), readWaterGoal: async () => () => 8 }));

const { default: TrendsSlot, describePoint } = await import("@/components/today/overview/TrendsSlot");
const TODAY = "2026-10-19";
const DAY: Macros = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };
const makeStore = (): Store => {
  const s = defaultStore();
  s.days = { "2026-10-14": { date: "2026-10-14", extras: [measuredEntry("a", 1840, 40, { at: `${TODAY}T12:00:00Z` })] },
    "2026-10-16": { date: "2026-10-16", extras: [measuredEntry("b", 2100, 40, { at: `${TODAY}T12:00:00Z` })] } };
  s.settings = { ...s.settings, activeTargetProfile: { revision: 1, rev: 1, effectiveFrom: "2026-09-01",
    training: DAY, rest: DAY, pins: { trainingKcal: null, restKcal: null, proteinG: null } } as never };
  return s;
};
const mount = async (over: Partial<OverviewData> = {}) => {
  render(<TrendsSlot data={{ date: TODAY, today: TODAY, when: "today", targets: DAY, consumed: DAY,
    partial: false, water: { cups: 4, goal: 8 }, next: null, planned: 0, store: makeStore(), ...over }} active />);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
};
const open = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const remount = async (h: HealthWindow, chart: RegExp, over: Partial<OverviewData> = {}) => {
  cleanup(); health.value = h; await mount(over); open(chart);
};

beforeEach(() => { motionState.reduce = false; health.value = { status: "ok", rows: [] }; });
afterEach(cleanup);

describe("TrendsSlot", () => {
  it("renders collapsed minis, opens chart/sr-only table/44px columns/readout/4-week view, and describes DATA-4", async () => {
    await mount();
    expect(screen.getAllByRole("button", { expanded: false }).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Calories: 1,970 kcal avg. Open chart", "Sleep: Connect. Open chart", "Activity: Connect. Open chart"]);
    expect(screen.queryByRole("img")).toBeNull();
    open(/^Calories:/);
    expect([screen.getByRole("button", { name: /^Calories:.*Close chart/ }).getAttribute("aria-expanded"),
      screen.getByRole("img").getAttribute("aria-label"), screen.getByRole("table").className.includes("sr-only"),
      within(screen.getByRole("table")).getAllByRole("row").length,
      screen.getAllByRole("button", { name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) · / }).length])
      .toEqual(["true", "Calories, last 7 days: averages 1,970 kcal over 2 days.", true, 8, 7]);
    expect(readFileSync("components/charts/Charts.module.css", "utf8"))
      .toMatch(/\.hit \{[^}]*flex: 1 1 0;[^}]*min-width: 0;[^}]*min-height: 44px;/);
    fireEvent.click(screen.getByRole("button", { name: /^Wed · / }));
    expect([document.querySelector("[aria-live]")?.textContent,
      Boolean(screen.getByRole("button", { name: "Thu · nothing logged" })), document.querySelectorAll("[data-bar]").length,
      Boolean(screen.getByText("Within 10% of your calorie target on 2 of 2 days."))])
      .toEqual(["Wed · 1,840 kcal · target 2,000 kcal", true, 2, true]);
    fireEvent.click(screen.getByRole("tab", { name: "4 weeks" }));
    expect(screen.getByRole("button", { name: "Week of Oct 13 · 1,970 kcal a day · target 2,000 kcal · 2 of 7 days" }))
      .toBeTruthy();
    const point = { date: "2026-10-15", end: "2026-10-15", value: null, target: 150, partial: true, days: 0, span: 1,
      training: false };
    const units = { weightUnit: "lb" as const, waterUnit: "cups" as const };
    expect([describePoint("protein", point, "week", units), describePoint("protein", { ...point, partial: false }, "week", units)])
      .toEqual(["Thu · protein not measured", "Thu · nothing logged"]);
  });

  it("handles sleep/activity states, missing target revision, and reduced motion", async () => {
    await mount(); open(/^Sleep:/);
    expect([screen.getByRole("link", { name: "No sleep recorded in these days. Connect a source in Settings." })
      .getAttribute("href"), screen.queryByRole("img")]).toEqual(["/settings", null]);
    await remount({ status: "off" }, /^Sleep:/);
    expect([screen.queryByRole("link", { name: /Connect health/ }),
      Boolean(screen.getByText("Health data isn't available here."))]).toEqual([null, true]);
    await remount({ status: "ok", rows: [healthRow("2026-01-01", { sleep_minutes: 430 })] }, /^Sleep:/);
    expect(screen.queryByRole("link", { name: /Connect health/ })).toBeNull();
    await remount({ status: "ok", rows: [healthRow("2026-10-18", { steps: 6000, active_kcal: 320, sleep_minutes: 430 })] },
      /^Activity:/);
    expect([Boolean(screen.getByText("Workouts aren't recorded yet.")), Boolean(screen.getByRole("img"))]).toEqual([true, true]);
    const s = makeStore(); s.settings = { ...s.settings, activeTargetProfile: null as never, targetHistory: [] };
    await remount({ status: "ok", rows: [] }, /^Calories:/, { store: s });
    expect([Boolean(screen.getByText("Targets start once your profile is finished.")),
      document.querySelectorAll("[data-target]").length]).toEqual([true, 0]);
    motionState.reduce = true; await remount({ status: "ok", rows: [] }, /^Calories:/);
    expect([...document.querySelectorAll("[data-bar]")].every((b) => !(b.getAttribute("style") ?? "").includes("scaleY(0)")))
      .toBe(true);
    motionState.reduce = false; await remount({ status: "ok", rows: [] }, /^Calories:/);
    expect([...document.querySelectorAll("[data-bar]")].every((b) => (b.getAttribute("style") ?? "").includes("scaleY(0)")))
      .toBe(true);
  });
});

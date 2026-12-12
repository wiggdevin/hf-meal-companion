// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { OverviewData } from "@/components/today/overview/types";
import { defaultStore } from "@/lib/store";
import type { HealthWindow } from "@/lib/trends/sources";
import type { LoggedFood, Macros, Store, StoredDay } from "@/lib/types";

const motionState = vi.hoisted(() => ({ reduce: false }));
const health = vi.hoisted(() => ({ value: { status: "ok", rows: [] } as HealthWindow }));

vi.mock("motion/react", async (original) => ({
  ...(await original<typeof import("motion/react")>()),
  useReducedMotion: () => motionState.reduce,
}));
vi.mock("@/lib/device/account", async (original) => ({
  ...(await original<typeof import("@/lib/device/account")>()),
  currentAccountOrNull: () => ({ userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", epoch: 1 }),
}));
vi.mock("@/lib/trends/sources", async (original) => ({
  ...(await original<typeof import("@/lib/trends/sources")>()),
  readHealthWindow: async () => health.value,
  readWaterWindow: async () => new Map([["2026-10-18", 6]]),
  readWaterGoal: async () => () => 8,
}));

const { default: TrendsSlot, describePoint } = await import("@/components/today/overview/TrendsSlot");

const TODAY = "2026-10-19";
const DAY: Macros = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };

/** A logged entry with one measured item: its snapshot holds the item's own amounts. */
function entry(id: string, kcal: number): LoggedFood {
  const macros = { kcal, protein: 40, carbs: 10, fat: 5 };
  const snapshot = { energy_kcal: { amount: kcal, unit: "kcal" }, protein: { amount: 40, unit: "g" } };
  return { id, foodId: "f", name: "Pasta", portionLabel: "1 plate", qty: 1, grams: 300, macros,
    items: [{ id: `${id}-i`, seq: 1, food_ref_id: "ref", grams: 300, qty: 300, unit: "g",
      snapshot: snapshot as never, foodId: "f", name: "Pasta", portionLabel: "300 g", macros }],
    at: `${TODAY}T12:00:00Z` };
}

function store(): Store {
  const s = defaultStore();
  const days: Record<string, StoredDay> = {
    "2026-10-14": { date: "2026-10-14", extras: [entry("a", 1840)] },
    "2026-10-16": { date: "2026-10-16", extras: [entry("b", 2100)] },
  };
  s.days = days;
  s.settings = { ...s.settings, activeTargetProfile: { revision: 1, rev: 1, effectiveFrom: "2026-09-01",
    training: DAY, rest: DAY, pins: { trainingKcal: null, restKcal: null, proteinG: null } } as never };
  return s;
}

function data(over: Partial<OverviewData> = {}): OverviewData {
  return { date: TODAY, today: TODAY, when: "today", targets: DAY, consumed: DAY, partial: false,
    water: { cups: 4, goal: 8 }, next: null, planned: 0, store: store(), ...over };
}

async function mount(over: Partial<OverviewData> = {}) {
  const utils = render(<TrendsSlot data={data(over)} active />);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return utils;
}

const open = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => { motionState.reduce = false; health.value = { status: "ok", rows: [] }; });
afterEach(cleanup);

describe("TrendsSlot", () => {
  it("collapsed is one row of three mini charts with each 7-day figure", async () => {
    await mount();
    const minis = screen.getAllByRole("button", { expanded: false });
    expect(minis.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Calories: 1,970 kcal avg. Open chart", "Sleep: Connect. Open chart", "Activity: Connect. Open chart",
    ]);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("opens in place with the chart, a hidden data table and tap columns that line up with the bars", async () => {
    await mount();
    open(/^Calories:/);
    expect(screen.getByRole("button", { name: /^Calories:.*Close chart/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("img").getAttribute("aria-label"))
      .toBe("Calories, last 7 days: averages 1,970 kcal over 2 days.");
    const table = screen.getByRole("table");
    expect(table.className).toContain("sr-only");
    expect(within(table).getAllByRole("row")).toHaveLength(8);
    const css = readFileSync("components/charts/Charts.module.css", "utf8");
    // Columns share the width evenly (never wider than their bars on a narrow phone) and stand 44 px tall.
    expect(css).toMatch(/\.hit \{[^}]*flex: 1 1 0;[^}]*min-width: 0;[^}]*min-height: 44px;/);
    expect(screen.getAllByRole("button", { name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) · / })).toHaveLength(7);
  });

  it("says a logged day whose protein nothing measured is not measured, not nothing logged (DATA-4)", () => {
    const point = { date: "2026-10-15", end: "2026-10-15", value: null, target: 150, partial: true, days: 0, span: 1,
      training: false };
    const units = { weightUnit: "lb" as const, waterUnit: "cups" as const };
    expect(describePoint("protein", point, "week", units)).toBe("Thu · protein not measured");
    expect(describePoint("protein", { ...point, partial: false }, "week", units)).toBe("Thu · nothing logged");
  });

  it("shows a column's readout on tap, and a missing day as a gap, never 0", async () => {
    await mount();
    open(/^Calories:/);
    fireEvent.click(screen.getByRole("button", { name: /^Wed · / }));
    expect(document.querySelector("[aria-live]")?.textContent).toBe("Wed · 1,840 kcal · target 2,000 kcal");
    expect(screen.getByRole("button", { name: "Thu · nothing logged" })).toBeTruthy();
    expect(document.querySelectorAll("[data-bar]")).toHaveLength(2);
    expect(screen.getByText("Within 10% of your calorie target on 2 of 2 days.")).toBeTruthy();
  });

  it("offers Connect health when health is on but no source sent sleep", async () => {
    health.value = { status: "ok", rows: [] };
    await mount();
    open(/^Sleep:/);
    const link = screen.getByRole("link", { name: "No sleep recorded in these days. Connect a source in Settings." });
    expect(link.getAttribute("href")).toBe("/settings");
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("pushes no dead Connect link when health is off for the deployment", async () => {
    health.value = { status: "off" };
    await mount();
    open(/^Sleep:/);
    expect(screen.queryByRole("link", { name: /Connect health/ })).toBeNull();
    expect(screen.getByText("Health data isn't available here.")).toBeTruthy();
  });

  it("does not offer Connect once a source sends sleep but the window has none", async () => {
    health.value = { status: "ok", rows: [{ local_date: "2026-01-01", steps: null, active_kcal: null, sleep_minutes: 430,
      body_mass_kg: null, sources: [], resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, provenance: {} }] };
    await mount();
    open(/^Sleep:/);
    expect(screen.queryByRole("link", { name: /Connect health/ })).toBeNull();
  });

  it("says workouts aren't recorded yet on the activity chart", async () => {
    health.value = { status: "ok", rows: [{ local_date: "2026-10-18", steps: 6000, active_kcal: 320, sleep_minutes: 430,
      body_mass_kg: null, sources: [], resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, provenance: {} }] };
    await mount();
    open(/^Activity:/);
    expect(screen.getByText("Workouts aren't recorded yet.")).toBeTruthy();
    expect(screen.getByRole("img")).toBeTruthy();
  });

  it("switches to 4 weeks of weekly means with the day count", async () => {
    await mount();
    open(/^Calories:/);
    fireEvent.click(screen.getByRole("tab", { name: "4 weeks" }));
    expect(screen.getByRole("button", { name: "Week of Oct 13 · 1,970 kcal a day · target 2,000 kcal · 2 of 7 days" })).toBeTruthy();
  });

  it("has no target before the first revision", async () => {
    const s = store();
    s.settings = { ...s.settings, activeTargetProfile: null as never, targetHistory: [] };
    await mount({ store: s });
    open(/^Calories:/);
    expect(screen.getByText("Targets start once your profile is finished.")).toBeTruthy();
    expect(document.querySelectorAll("[data-target]")).toHaveLength(0);
  });

  it("draws bars without the rise under reduced motion", async () => {
    motionState.reduce = true;
    await mount();
    open(/^Calories:/);
    for (const bar of document.querySelectorAll("[data-bar]")) expect(bar.getAttribute("style") ?? "").not.toContain("scaleY(0)");
    cleanup();
    motionState.reduce = false;
    await mount();
    open(/^Calories:/);
    expect([...document.querySelectorAll("[data-bar]")].every((bar) => (bar.getAttribute("style") ?? "").includes("scaleY(0)")))
      .toBe(true);
  });
});

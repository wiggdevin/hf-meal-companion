// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { OverviewData } from "@/components/today/overview/types";
import { defaultStore } from "@/lib/store";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { HealthWindow, WorkoutWindow } from "@/lib/trends/sources";
import type { Macros, Store } from "@/lib/types";
import { healthRow, measuredEntry } from "./fixtures";

const motionState = vi.hoisted(() => ({ reduce: false }));
const health = vi.hoisted(() => ({ value: { status: "ok", rows: [] } as HealthWindow }));
const NEVER = new Promise<WorkoutWindow>(() => {});
const training = vi.hoisted(() => ({ value: null as unknown, reads: 0 }));
vi.mock("motion/react", async (orig) => ({ ...(await orig<typeof import("motion/react")>()),
  useReducedMotion: () => motionState.reduce }));
vi.mock("@/lib/device/account", async (orig) => ({ ...(await orig<typeof import("@/lib/device/account")>()),
  currentAccountOrNull: () => ({ userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", epoch: 1 }) }));
vi.mock("@/lib/trends/sources", async (orig) => ({ ...(await orig<typeof import("@/lib/trends/sources")>()),
  readHealthWindow: async () => health.value, readWorkoutWindow: async () => { training.reads += 1; return training.value; },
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

const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });
const done = (...workouts: [date: string, name: string, minutes: number][]): WorkoutWindow =>
  ({ status: "ok", workouts: workouts.map(([date, name, minutes]) => ({ date, name, minutes })) });
const activity = async (h: HealthWindow, w: WorkoutWindow | Promise<WorkoutWindow>) => {
  cleanup(); health.value = h; training.value = w; await mount(); await settle();
  const closed = screen.getByRole("button", { name: /^Activity:/ }).getAttribute("aria-label");
  open(/^Activity:/); await settle(); return closed;
};
const MOVED: HealthWindow = { status: "ok", rows: [healthRow("2026-10-18", { active_kcal: 320 })] };
const BARE: HealthWindow = { status: "ok", rows: [] };

beforeEach(() => { motionState.reduce = false; health.value = { status: "ok", rows: [] }; training.value = done(); training.reads = 0; });
afterEach(cleanup);

describe("TrendsSlot", () => {
  it("renders collapsed minis, opens chart/sr-only table/44px columns/readout/4-week view, and describes DATA-4", async () => {
    await mount();
    expect(screen.getAllByRole("button", { expanded: false }).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Calories: 1,970 kcal avg. Open chart", "Sleep: Connect. Open chart", "Activity: Connect. Open chart"]);
    expect(screen.queryByRole("img")).toBeNull();
    open(/^Calories:/);
    expect([screen.getByRole("button", { name: /^Calories:.*Close chart/ }).getAttribute("aria-expanded"),
      screen.getByRole("img").getAttribute("aria-label"), screen.getByRole("table").parentElement?.className.includes("sr-only"),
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
    const point = { date: "2026-10-15", end: "2026-10-15", value: null, target: 150, partial: true, days: 0, span: 1 };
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

  it("Activity counts the finished workouts, marks their days and names them, once the card is open", async () => {
    const closed = await activity(MOVED, done(["2026-10-01", "Long run", 95], ["2026-10-14", "Easy run", 30], ["2026-10-18", "Upper body", 45], ["2026-10-18", "Walk", 60]));
    expect([closed, screen.queryByText(/aren't recorded/)]).toEqual(["Activity: 320 kcal avg. Open chart", null]);
    expect(screen.getByText("3 workouts in the last 7 days, 2 h 15 min.")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Activity, last 7 days: averages 320 kcal over 1 day. 3 workouts, 2 h 15 min.");
    expect(screen.getByRole("img").querySelectorAll("circle").length).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: /^Sun · / }));
    expect(document.querySelector("[aria-live]")?.textContent).toBe("Sun · 320 kcal · Upper body, 45 min · Walk, 1 h");
    expect([screen.getByRole("button", { name: /^Wed · / }), screen.getByRole("button", { name: /^Thu · / })].map((b) => b.getAttribute("aria-label")))
      .toEqual(["Wed · Easy run, 30 min", "Thu · no data"]);
    fireEvent.click(screen.getByRole("tab", { name: "4 weeks" }));
    expect([Boolean(screen.getByText("4 workouts in the last 4 weeks, 3 h 50 min.")), screen.getByRole("img").querySelectorAll("circle").length]).toEqual([true, 0]);
    expect(screen.getByRole("button", { name: "Week of Oct 13 · 320 kcal a day · 1 of 7 days · 3 workouts, 2 h 15 min" })).toBeTruthy();
    open(/^Calories:/);
    expect([screen.queryByText(/workout/), screen.getByRole("img").querySelectorAll("circle").length]).toEqual([null, 0]);
  });

  it("a day that was only planned for training gets no mark, and a week with none says so", async () => {
    const s = makeStore(); s.days["2026-10-15"] = { date: "2026-10-15", dayTypeOverride: "training-10" };
    training.value = done(); await remount(MOVED, /^Activity:/, { store: s }); await settle();
    expect([screen.getByRole("img").querySelectorAll("circle").length, Boolean(screen.getByText("No workouts recorded in the last 7 days."))]).toEqual([0, true]);
  });

  it("shows workouts to someone with no active calories, instead of asking to connect a source", async () => {
    expect(await activity(BARE, done(["2026-10-17", "Upper body", 45]))).toBe("Activity: 1 workout. Open chart");
    expect([Boolean(screen.getByText("1 workout in the last 7 days, 45 min.")), screen.getByRole("img").getAttribute("aria-label"), document.querySelector("[data-empty]")])
      .toEqual([true, "Activity, last 7 days: 1 workout, 45 min.", null]);
    const above = () => document.querySelector("[aria-live]")?.textContent; expect(above()).toBe("No active calories in these days.");
    await activity({ status: "unavailable" }, done(["2026-10-17", "Upper body", 45]));
    expect([above(), Boolean(screen.getByText("1 workout in the last 7 days, 45 min."))]).toEqual(["Active calories can't be read right now.", true]);
    expect(await activity(BARE, done(["2026-10-01", "Upper body", 45]))).toBe("Activity: No data. Open chart");
    expect([screen.getByText("No activity recorded in these days.").closest("a"), screen.queryByRole("img")]).toEqual([null, null]);
    expect(await activity(BARE, done())).toBe("Activity: Connect. Open chart");
    expect(screen.getByRole("link", { name: /^No activity recorded in these days\. Connect/ })).toBeTruthy();
  });

  it("claims nothing about workouts while they load or cannot be read, and keeps what it read before", async () => {
    await activity(MOVED, NEVER);
    expect([Boolean(screen.getByText("Loading workouts…")), screen.queryByText(/No workouts/)]).toEqual([true, null]);
    expect(await activity(BARE, NEVER)).toBe("Activity: …. Open chart");
    expect([Boolean(screen.getByText("Loading…")), screen.queryByText(/No activity|Connect a source/)]).toEqual([true, null]);
    await activity(MOVED, { status: "unavailable" });
    expect([Boolean(screen.getByText("Workouts can't be read right now.")), screen.queryByText(/No workouts/)]).toEqual([true, null]);
    expect(await activity(BARE, { status: "unavailable" })).toBe("Activity: No data. Open chart");
    expect([Boolean(screen.getByText("No active calories in these days. Workouts can't be read right now.")), screen.queryByText(/No activity|Connect a source/)]).toEqual([true, null]);
    await activity(MOVED, done(["2026-10-17", "Upper body", 45])); training.value = { status: "unavailable" };
    await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); }); await settle();
    expect(screen.getByText("1 workout in the last 7 days, 45 min.")).toBeTruthy();
    training.value = done(["2026-10-17", "Upper body", 45], ["2026-10-19", "Walk", 20]);
    await act(async () => { window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); }); await settle();
    expect(screen.getByText("2 workouts in the last 7 days, 1 h 5 min.")).toBeTruthy();
  });

  it("asks for workouts only when the card opens, if the closed card has calories to show", async () => {
    health.value = MOVED; await mount(); await settle(); expect(training.reads).toBe(0);
    open(/^Calories:/); await settle(); expect(training.reads).toBe(1);
  });
});

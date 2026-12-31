// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderBlock } from "@/components/coach/blocks";
import { bodyColumns } from "@/components/coach/blocks/body-trend";
import { hydrateBodyChart, type BodyChart, type BodyPoint } from "@/lib/coach/blocks/hydrate-body-chart";
import type { WaterUnit } from "@/lib/water-units";

afterEach(cleanup);
const block = (chart: BodyChart, start: string, end: string, points: BodyPoint[], waterUnit?: WaterUnit) => hydrateBodyChart(chart, { id: "c", range: { start, end }, points, waterUnit })!;
const describes = (b: ReturnType<typeof block>) => bodyColumns(b, b.chart as BodyChart).cols.map((c) => c.describe);

describe("sleep, steps, water and training on a card", () => {
  it("gives every day a column, and a day with nothing recorded is empty, not zero", () => {
    const week = block("sleep_trend", "2026-09-12", "2026-09-18", [{ date: "2026-09-13", value: 420 }, { date: "2026-09-18", value: 485 }]);
    const { container } = render(renderBlock(week, {} as never)!);
    expect([container.querySelectorAll("[data-bar]").length, container.querySelectorAll("tbody tr").length, container.querySelectorAll("[data-target]").length]).toEqual([2, 7, 0]);
    expect([...container.querySelectorAll("svg text")].map((n) => n.textContent)).toEqual(["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"]);
    expect(screen.getByRole("figure", { name: "Sleep, Sep 12 – Sep 18, 2026 (2 nights); Average 7 h 33 min a night over 2 nights" })).toBeTruthy();
    expect(screen.getByText("Average 7 h 33 min a night over 2 nights", { selector: "p" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    expect(screen.getByText("Fri Sep 18 · 8 h 5 min", { selector: "p" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    expect(screen.getByText("Thu Sep 17 · no sleep recorded", { selector: "p" })).toBeTruthy();
    expect(screen.queryByText(/dashed bar/)).toBeNull();
  });
  it("draws today dashed while it is still being counted", () => {
    const { container } = render(renderBlock(block("steps_trend", "2026-09-12", "2026-09-18", [{ date: "2026-09-17", value: 9000 }, { date: "2026-09-18", value: 2500, partial: true }]), {} as never)!);
    expect(container.querySelectorAll("[data-partial]").length).toBe(1);
    expect(screen.getByText("The dashed bar is today, and today is not over yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fri Sep 18 · 2,500 steps so far" })).toBeTruthy();
  });
  it("adds up a week of training, and averages a week of the others over the days that are over", () => {
    const trained = block("training_trend", "2026-08-29", "2026-09-18", [{ date: "2026-09-01", value: 45, count: 1 }, { date: "2026-09-13", value: 60, count: 1 }, { date: "2026-09-17", value: 80, count: 2 }]);
    expect(describes(trained)).toEqual(["Week Aug 29 – Sep 4, 2026 · 45 min in 1 workout", "Week Sep 5 – Sep 11, 2026 · no workout", "Week Sep 12 – Sep 18, 2026 · 2 h 20 min in 3 workouts"]);
    const drunk = block("water_trend", "2026-08-29", "2026-09-18", [{ date: "2026-09-13", value: 6 }, { date: "2026-09-14", value: 9 }, { date: "2026-09-18", value: 1, partial: true }], "cups");
    expect(describes(drunk).at(-1)).toBe("Week Sep 12 – Sep 18, 2026 · 7.5 cups a day · 3 of 7 days recorded, today not counted");
    const early = block("steps_trend", "2026-08-29", "2026-09-18", [{ date: "2026-09-10", value: 6000 }, { date: "2026-09-18", value: 812, partial: true }]);
    expect(describes(early).slice(1)).toEqual(["Week Sep 5 – Sep 11, 2026 · 6,000 steps a day · 1 of 7 days recorded", "Week Sep 12 – Sep 18, 2026 · 812 steps so far today"]);
    expect(describes(block("training_trend", "2026-09-17", "2026-09-18", [{ date: "2026-09-17", value: 80, count: 2 }]))).toEqual(["Thu Sep 17 · 1 h 20 min in 2 workouts", "Fri Sep 18 · no workout"]);
  });
});

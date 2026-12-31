// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import ChartBlock from "@/components/coach/blocks/chart";
import { renderBlock } from "@/components/coach/blocks";
import { uiBlockSchema, type ChartBlockV1 } from "@/lib/coach/ui-blocks";
import { averageText, trendColumns, trendDays, type TrendDay } from "@/components/coach/blocks/nutrition-trend";
import { VALID_TREND } from "@/tests/fixtures/coach-chart-blocks";

afterEach(cleanup);
const base = { kind: "chart", v: 1, id: "chart-1", unit: "lb", caption: "Weight this month" } as const;
const draw = (block: ChartBlockV1) => (cleanup(), render(renderBlock(block, {} as never)).container);
const show = (block: ChartBlockV1) => (cleanup(), render(<ChartBlock block={block} />).container);
const lbl = (s: string | RegExp) => screen.getByLabelText(s);
const role = (r: string, name: string | RegExp) => screen.getByRole(r, { name });
const txt = (s: string | RegExp, o?: { selector?: string }) => screen.getByText(s, o);
const bars = (c: HTMLElement) => c.querySelectorAll("[data-bar]");
const axis = (c: HTMLElement) => [...c.querySelectorAll("svg text")].map((n) => n.textContent);
const noLegend = () => expect(screen.queryByText(/Dashed bars/)).toBeNull();
const isoDays = (start: string, n: number) => Array.from({ length: n }, (_, i) =>
  new Date(Date.parse(`${start}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
const sr = (label: string, xs: string[], y: (x: string, i: number) => number | null) =>
  ({ label, points: xs.map((x, i) => ({ x, y: y(x, i) })) });
const day = (date: string, value: number | null, partial = false): TrendDay => ({ date, value, target: 120, partial });
const wkLbl = (range: string, m: number, l: number, d = 7) =>
  `Week ${range} · 100 g protein · target 120 g a day · ${m} measured of ${l} logged · ${d} of 7 days`;
const macrosToday = (partial?: true): ChartBlockV1 => ({
  ...base, chart: "macros_today", unit: "g / kcal", caption: "Today's macros and calories", ...(partial ? { partial } : {}),
  series: [sr("Consumed", ["protein", "carbs", "kcal", "fat"], (_, i) => [80, 120, 1300, 40][i]),
    sr("Target", ["protein", "carbs", "fat", "kcal"], (_, i) => [130, 220, 65, 2100][i])],
});
describe("chart block", () => {
  it("renders populated weight sparkline, MacroRings (full/partial), and nothing for an empty series", () => {
    show({ ...base, chart: "weight_trend", series: [{ label: "Forecast", points: [{ x: "2026-09-19", y: 140 }] },
      { label: "Weight", points: [{ x: "2026-09-18", y: 126.5 }, { x: "2026-09-19", y: 127 }] }] });
    expect([Boolean(txt("Weight this month")), screen.getAllByLabelText(/last value 127 lb/).length > 0]).toEqual([true, true]);
    show(macrosToday());
    expect([lbl("Calories: 1,300 of 2,100 kcal"), txt("Today's macros and calories"),
      lbl(/last value 1300 g \/ kcal/)].every(Boolean)).toBe(true);
    expect(screen.queryByText(/at most|at least/)).toBeNull();
    show(macrosToday(true));
    expect(txt(/at most/)).toBeTruthy();
    expect(show({ ...base, chart: "weight_trend", series: [{ label: "Weight", points: [] }] }).innerHTML).toBe("");
  });
  describe("nutrition trends", () => {
    const kcal = (dates: string[], extra: Partial<ChartBlockV1> = {}): ChartBlockV1 => ({
      ...base, chart: "kcal_week", unit: "kcal", days: dates.length, start: dates[0], end: dates.at(-1),
      caption: "Calories, a test window",
      series: [sr("Consumed", dates, (_, i) => 1500 + i * 10), sr("Target", dates, () => 2100)], ...extra,
    });

    it("renders a week, thinned fortnight, 90-day buckets, and target-only complete weeks", () => {
      const wk = draw(kcal(isoDays("2026-09-10", 7)));
      expect([bars(wk).length, wk.querySelectorAll("[data-target]").length]).toEqual([7, 7]);
      for (const b of bars(wk)) expect(b.getAttribute("class")).toMatch(/edged/);
      expect(axis(wk)).toEqual(["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"]);
      for (const [r, n] of [["columnheader", "Day"], ["rowheader", "Thu, Sep 10, 2026"],
        ["figure", /last logged day Sep 16: 1,560 kcal$/]] as const) expect(role(r, n)).toBeTruthy();
      expect([txt("Calories: Calories, a test window"), txt("Calories, a test window")].every(Boolean)).toBe(true);
      noLegend();
      expect(axis(draw(kcal(isoDays("2026-08-28", 10))))).toEqual(["", "Aug 29", "", "31", "", "Sep 2", "", "4", "", "6"]);
      const d90 = isoDays("2026-07-01", 90);
      expect(bars(draw(kcal(d90, { series: [sr("Consumed", d90, () => 1500), sr("Target", d90, () => 2000)] })))).toHaveLength(13);
      for (const [r, n] of [["columnheader", "Week"], ["rowheader", "Jul 1 – Jul 6, 2026"],
        ["rowheader", "Sep 22 – Sep 28, 2026"], ["group", "Choose a week"]] as const) expect(role(r, n)).toBeTruthy();
      expect(lbl("Week Jul 1 – Jul 6, 2026 · 1,500 kcal · target 2,000 kcal a day · 6 measured of 6 logged · 6 of 7 days")).toBeTruthy();
      const d20 = isoDays("2026-09-01", 20);
      const t = draw(kcal(d20, { series: [sr("Consumed", d20, (x) => (x === "2026-09-09" ? null : 1500)),
        sr("Target", d20.filter((x) => x !== "2026-09-03" && x !== "2026-09-09"), () => 2000)] }));
      expect([bars(t).length, [...t.querySelectorAll("[data-target]")].map((l) => l.getAttribute("data-target"))])
        .toEqual([3, ["1", "2"]]);
    });
    it("floors lower bounds, names average samples, steps days, and replays VALID_TREND", () => {
      expect(trendColumns([day("2026-09-17", 89.7, true), day("2026-09-18", 89.7)], "protein",
        { start: "2026-09-17", end: "2026-09-18" }).cols.map((c) => c.describe)).toEqual([
        "Thu Sep 17 · at least 89 g protein · target 120 g", "Fri Sep 18 · 90 g protein · target 120 g",
      ]);
      expect([averageText([day("2026-09-16", 80), day("2026-09-17", 100), day("2026-09-18", 40, true),
        day("2026-09-19", null)], "protein"),
      averageText([day("2026-09-18", 40.9, true), day("2026-09-19", 50.9, true)], "protein"),
      averageText([day("2026-09-19", null)], "fat")]).toEqual([
        "Average 90 g protein a day over 2 days fully measured",
        "At least 45 g protein a day over 2 days logged", "No measured fat in these days.",
      ]);
      draw(kcal(isoDays("2026-09-10", 3)));
      const next = role("button", "Next day");
      expect([next.getAttribute("class")?.match(/min-h-11/)?.[0], next.getAttribute("class")?.match(/min-w-11/)?.[0]])
        .toEqual(["min-h-11", "min-w-11"]);
      fireEvent.click(next);
      expect(txt("Thu Sep 10 · 1,500 kcal · target 2,100 kcal", { selector: "p" })).toBeTruthy();
      expect((role("button", "Previous day") as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(next);
      expect(txt("Fri Sep 11 · 1,510 kcal · target 2,100 kcal", { selector: "p" })).toBeTruthy();
      const block = uiBlockSchema.parse(VALID_TREND) as ChartBlockV1;
      expect([bars(draw(block)).length, Boolean(lbl("Fri Sep 18 · protein not measured")),
        Boolean(lbl("Sat Sep 19 · 91 g protein · target 135 g")), trendDays(block, "protein").map((d) => d.value)])
        .toEqual([1, true, true, [null, 90.5]]);
    });
  });
  describe("macros_trend", () => {
    const dates = ["2026-09-15", "2026-09-17", "2026-09-19"];
    const trend = (over: Partial<ChartBlockV1> = {}): ChartBlockV1 => ({
      ...base, chart: "macros_trend", unit: "g", days: 14, start: "2026-09-06", end: "2026-09-19",
      caption: "Protein, carbs and fat, Sep 6 – Sep 19, 2026 (3 logged days)", series: [
        sr("Protein", dates, (_, i) => 80 + i * 10), sr("Protein target", dates.slice(1), () => 120),
        sr("Carbs", dates, () => 150), sr("Carbs target", dates.slice(1), () => 200),
        sr("Fat", dates, () => 55), sr("Fat target", dates.slice(1), () => 60),
      ], ...over,
    });
    it("draws bars/targets, switches chips, honors focus, and keeps chips when empty", () => {
      const m = draw(trend());
      expect([bars(m).length, m.querySelectorAll("[data-target]").length, m.querySelector("[data-target='0']")]).toEqual([3, 2, null]);
      expect(role("figure", /last logged day Sep 19: 100 g protein, 150 g carbs, 55 g fat$/)).toBeTruthy();
      expect(role("img", "Protein by logged day: last logged day Sep 19 · 100 g protein · target 120 g.")).toBeTruthy();
      expect([txt("Protein: Protein, carbs and fat, Sep 6 – Sep 19, 2026 (3 logged days)"),
        lbl("Sat Sep 19 · 100 g protein · target 120 g"),
        txt("Average 90 g protein a day over 3 days fully measured")].every(Boolean)).toBe(true);
      fireEvent.click(role("button", "Fat"));
      expect([role("button", "Fat").getAttribute("aria-pressed"), Boolean(lbl("Sat Sep 19 · 55 g fat · target 60 g"))])
        .toEqual(["true", true]);
      draw(trend({ focus: "carbs" }));
      expect([role("button", "Carbs").getAttribute("aria-pressed"), Boolean(lbl("Sat Sep 19 · 150 g carbs · target 200 g"))])
        .toEqual(["true", true]);
      draw(trend({ series: [] }));
      expect([txt("No logged days for protein yet."), role("group", "Macro")].every(Boolean)).toBe(true);
      fireEvent.click(role("button", "Fat"));
      expect(txt("No logged days for fat yet.")).toBeTruthy();
    });
    it("clears the picked day on every macro button, in the same line that is read aloud", () => {
      const m = draw(trend()), said = () => m.querySelector("[aria-live]")!, line = said();
      for (const macro of ["Protein", "Fat"]) {
        fireEvent.click(role("button", "Previous day"));
        expect(said().textContent).toContain("Sat Sep 19");
        fireEvent.click(role("button", macro));
        expect([said().textContent?.startsWith("Average"), said() === line]).toEqual([true, true]);
      }
    });
    it("handles partial legends and weekly means past fourteen days", () => {
      const p = draw(trend({ partial: true, series: [
        { label: "Protein", points: [{ x: dates[0], y: 80 }, { x: dates[1], y: 90.8, partial: true }, { x: dates[2], y: 100 }] },
        sr("Protein target", dates.slice(1), () => 120),
      ] }));
      expect([p.querySelectorAll("[data-partial]").length, Boolean(lbl("Thu Sep 17 · at least 90 g protein · target 120 g")),
        Boolean(txt(/partly measured/))]).toEqual([1, true, true]);
      const fatPart = { label: "Fat", points: dates.map((x) => ({ x, y: 55, partial: true as const })) };
      const blankPart = { label: "Protein", points: [{ x: dates[0], y: 80 },
        { x: dates[1], y: null, partial: true as const }, { x: dates[2], y: 100 }] };
      for (const series of [[...trend().series.filter((r) => r.label !== "Fat"), fatPart], [blankPart]]) {
        draw(trend({ partial: true, series }));
        noLegend();
      }
      const d30 = isoDays("2026-08-21", 30);
      expect(bars(draw(trend({ days: 30, start: "2026-08-21", end: "2026-09-19",
        series: [sr("Protein", d30, () => 100), sr("Protein target", d30, () => 120)] })))).toHaveLength(5);
      expect([screen.getAllByLabelText(/^Week .* · 100 g protein · target 120 g a day · 7 measured of 7 logged · 7 of 7 days$/).length,
        Boolean(lbl(wkLbl("Aug 21 – Aug 22, 2026", 2, 2, 2)))]).toEqual([4, true]);
      const d21 = isoDays("2026-08-30", 21);
      const v21 = draw(trend({ days: 21, start: "2026-08-30", end: "2026-09-19", series: [
        { label: "Protein", points: d21.map((x) => (x === "2026-09-15" ? { x, y: null, partial: true as const } : { x, y: 100 })) },
        sr("Protein target", d21.filter((x) => x !== "2026-09-15"), () => 120)] }));
      expect([v21.querySelectorAll("[data-partial]").length, Boolean(lbl(wkLbl("Sep 13 – Sep 19, 2026", 6, 7)))]).toEqual([0, true]);
      noLegend();
    });
  });
});

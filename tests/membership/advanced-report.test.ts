/** The arithmetic of the advanced report, and the reads behind it. */
import { describe, expect, it } from "vitest";
import { addIsoDays } from "@/lib/server/account-day";
import type { ChartIntakeDay } from "@/lib/server/intake-window";
import { advancedReport, buildAdvancedReport } from "@/lib/server/reports/advanced";
import { makeFakeSupabase, type DbRow } from "../server/_helpers";

// A Sunday, so the period is Sunday 2 September to Saturday 29 September 2040.
const TODAY = "2040-09-30";
const ago = (days: number) => addIsoDays(TODAY, -days);
const TARGET = { kcal: 2000, protein: 100, carbs: 200, fat: 70 };
type Options = { kcal?: number | null; protein?: number | null; partial?: boolean; target?: ChartIntakeDay["target"] };
const day = (daysAgo: number, { kcal = 2000, protein = 100, partial = false, target = TARGET }: Options = {}): ChartIntakeDay => ({
  date: ago(daysAgo), target, kcal: { value: kcal, partial }, protein: { value: protein, partial },
  carbs: { value: 200, partial }, fat: { value: 70, partial },
});
const days = (from: number, to: number, o?: Options) => Array.from({ length: from - to + 1 }, (_, i) => day(from - i, o));
const NONE = { average: null, target: null, days: 0 };

describe("periods", () => {
  it("covers the 28 days before today and the 28 before those, and nothing outside", () => {
    const report = buildAdvancedReport(TODAY, [day(57, { kcal: 9000 }), ...days(56, 29, { kcal: 1800 }), ...days(28, 1),
      day(0, { kcal: 9000 })], []);
    expect([report.period, report.previousPeriod]).toEqual([
      { start: "2040-09-02", end: "2040-09-29" }, { start: "2040-08-05", end: "2040-09-01" }]);
    expect(report.macros.kcal).toEqual({
      current: { average: 2000, target: 2000, days: 28 }, previous: { average: 1800, target: 2000, days: 28 } });
    expect(report.loggedDays).toBe(28);
  });

  it("splits the period into four whole weeks and seven weekdays", () => {
    const report = buildAdvancedReport(TODAY, [...days(28, 22, { kcal: 1400 }), ...days(21, 1)], []);
    expect(report.weeks.map((w) => [w.start, w.end, w.kcal.average, w.kcal.days])).toEqual([
      ["2040-09-02", "2040-09-08", 1400, 7], ["2040-09-09", "2040-09-15", 2000, 7],
      ["2040-09-16", "2040-09-22", 2000, 7], ["2040-09-23", "2040-09-29", 2000, 7]]);
    expect(report.weekdays.map((d) => [d.weekday, d.kcal.average, d.kcal.days])).toEqual(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) => [weekday, 1850, 4]));
  });

  it("puts a day under its own weekday", () => {
    const saturdays = [1, 8, 15, 22].map((n) => day(n, { kcal: 3000 }));
    const { weekdays } = buildAdvancedReport(TODAY, saturdays, []);
    expect(weekdays.flatMap((d) => (d.kcal.average === null ? [] : [[d.weekday, d.kcal.average]]))).toEqual([[6, 3000]]);
  });
});

describe("what counts", () => {
  it("leaves out a day that is not fully known instead of reading it as less", () => {
    const report = buildAdvancedReport(TODAY, [...days(10, 4), day(3, { kcal: 300, partial: true }), day(2, { kcal: null })], []);
    expect(report.loggedDays).toBe(9);
    expect(report.macros.kcal.current).toEqual({ average: 2000, target: 2000, days: 7 });
    expect(report.macros.protein.current.days).toBe(8);
    expect(report.calorieTarget).toEqual({ days: 7, near: 7, above: 0, below: 0 });
  });

  it("gives no average below the minimum, and still says how many days there were", () => {
    const report = buildAdvancedReport(TODAY, days(6, 1), []);
    expect(report.macros.kcal.current).toEqual({ average: null, target: null, days: 6 });
    expect(report.weeks[3].kcal).toEqual({ average: 2000, target: 2000, days: 6 });
    expect(report.weekdays[6].kcal).toEqual({ average: null, target: null, days: 1 });
  });

  it("compares with a target only when every counted day had one", () => {
    const report = buildAdvancedReport(TODAY, [...days(10, 2), day(1, { target: null })], []);
    expect(report.macros.kcal.current).toEqual({ average: 2000, target: null, days: 10 });
    expect(report.calorieTarget.days).toBe(9);
  });

  it("counts a day at exactly 10 % from its target as near", () => {
    const kcal = [1799, 1800, 2000, 2200, 2201];
    const report = buildAdvancedReport(TODAY, kcal.map((value, i) => day(i + 1, { kcal: value })), []);
    expect(report.calorieTarget).toEqual({ days: 5, near: 3, above: 1, below: 1 });
  });

  it("counts exactly 10 % as near when the amounts are decimals", () => {
    const target = { ...TARGET, kcal: 2003 };
    const report = buildAdvancedReport(TODAY, [2203.3, 1802.7, 2203.4, 1802.6].map((kcal, i) => day(i + 1, { kcal, target })), []);
    expect(report.calorieTarget).toEqual({ days: 4, near: 2, above: 1, below: 1 });
  });

  it("is complete and empty for an account that logged nothing", () => {
    const report = buildAdvancedReport(TODAY, [], []);
    expect(report).toMatchObject({ loggedDays: 0, weight: null, calorieTarget: { days: 0, near: 0, above: 0, below: 0 } });
    for (const key of ["kcal", "protein", "carbs", "fat"] as const) expect(report.macros[key]).toEqual({ current: NONE, previous: NONE });
    expect([report.weeks.length, report.weekdays.length]).toEqual([4, 7]);
  });
});

describe("weight", () => {
  const weighed = (...rows: [number, number][]) => rows.map(([n, kg]) => ({ date: ago(n), kg }));
  it("is the trend per week, which one odd reading does not move", () => {
    const steady = [28, 21, 14, 7, 1].map((n): [number, number] => [n, 70 + n * 0.05]);
    expect(buildAdvancedReport(TODAY, [], weighed(...steady)).weight).toEqual({ kgPerWeek: -0.35, weighIns: 5 });
    const odd = buildAdvancedReport(TODAY, [], weighed(...steady, [10, 90])).weight!;
    expect(Math.abs(odd.kgPerWeek + 0.35)).toBeLessThan(0.1);
  });
  it("takes the middle of several readings on one day, in whatever order they come", () => {
    const [first, extra] = [weighed([25, 70], [18, 70], [11, 70]), weighed([4, 70], [4, 73])];
    const trends = [extra, [...extra].reverse()].map((last) => buildAdvancedReport(TODAY, [], [...first, ...last]).weight);
    // The last day is 71.5 kg: the slopes are 0, 0, 0 and 0.5, 0.75, 1.5 kg a week.
    expect(trends).toEqual([{ kgPerWeek: 0.25, weighIns: 4 }, { kgPerWeek: 0.25, weighIns: 4 }]);
  });
  it.each([0, -70])("ignores a reading of %d kg, for the line and for the minimum", (kg) => {
    const three = weighed([28, 70], [14, 70], [1, 70]);
    expect(buildAdvancedReport(TODAY, [], [...three, ...weighed([7, kg])]).weight).toBeNull();
    expect(buildAdvancedReport(TODAY, [], [...three, ...weighed([21, 70], [7, kg])]).weight).toEqual({ kgPerWeek: 0, weighIns: 4 });
  });
  it.each([
    ["three weigh-ins", weighed([28, 70], [14, 70], [1, 70])],
    ["thirteen days", weighed([14, 70], [10, 70], [5, 70], [1, 70])],
    ["weigh-ins from before the period", weighed([50, 70], [40, 70], [30, 70], [1, 70])],
  ])("is left out for %s", (_, rows) => {
    expect(buildAdvancedReport(TODAY, [], rows).weight).toBeNull();
  });
});

describe("the reads", () => {
  const USER = "6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f11";
  const entry = (daysAgo: number, kcal: number, user_id = USER): DbRow => ({
    id: `e-${user_id}-${daysAgo}`, user_id, local_date: ago(daysAgo), slot: "meal-1", deleted_at: null,
    log_items: [{ seq: 0, qty: 1, unit: "g", grams: 100, food_ref_id: "f", nutrition_partial: false, snapshot: {
      energy_kcal_calc: { amount: kcal }, protein: { amount: 90 }, carbohydrate: { amount: 150 }, fat_total: { amount: 50 } } }],
  });
  const weighIn = (daysAgo: number, value: number, user_id = USER): DbRow =>
    ({ user_id, local_date: ago(daysAgo), value, unit: "kg", source_kind: "manual" });

  it("reports the account's own log and weigh-ins, and leaves today out", async () => {
    const tables = {
      log_entries: [entry(0, 9000), ...Array.from({ length: 8 }, (_, i) => entry(i + 1, 1900)), entry(30, 1500), entry(3, 9000, "other")],
      weigh_ins: [...[1, 8, 15, 22].map((n) => weighIn(n, 70)), weighIn(4, 200, "other")],
    };
    const report = await advancedReport(makeFakeSupabase(tables), USER, TODAY);
    expect(report.loggedDays).toBe(8);
    expect(report.macros.kcal.current).toEqual({ average: 1900, target: null, days: 8 });
    expect(report.macros.kcal.previous).toEqual({ average: null, target: null, days: 1 });
    expect(report.weight).toEqual({ kgPerWeek: 0, weighIns: 4 });
  });

  it.each(["log_entries", "plan_days", "target_profiles", "weigh_ins"])("fails as a whole when %s cannot be read", async (table) => {
    const db = makeFakeSupabase({}, { onQuery: (q) => (q.table === table ? { data: null, error: { code: "57014", message: "timeout" } } : undefined) });
    await expect(advancedReport(db, USER, TODAY)).rejects.toMatchObject({ message: "timeout" });
  });
});

import { describe, expect, it } from "vitest";
import { projectPulledEntry } from "@/lib/log/pulled-entry";
import { EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import { account, build, DATE, eatenAt, entry as dayEntry, item, line, saved } from "@/lib/rebalance/__fixtures__/days";
import { defaultStore } from "@/lib/store";
import { activeIntake, insights, proteinTraining, sleepIntake, weekendIntake } from "@/lib/trends/insights";
import { buildTrendDays, dailyPoints, dayIntake, dayMacroIntake, formatMetric, goalProgress, isoShift,
  sevenDayMean, weekdayShort, weeklyPoints, windowDates, type TrendDay } from "@/lib/trends/series";
import { streak, streakFigure, streaks } from "@/lib/trends/streaks";
import type { ConsumedRecipeSnapshot, LoggedItem, Macros, Store, StoredDay } from "@/lib/types";
import { healthRow, measuredEntry, trendDays } from "./fixtures";

const [TODAY, END] = ["2026-10-19", "2026-10-18"];
const DAY: Macros = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };
const food = (): LoggedItem => item({ reported: 200, legacyKcal: 200 });
const noProtein = (): LoggedItem => { const r = food(); delete (r.snapshot as Record<string, unknown>).protein; return r; };
const recipe = (kcal: number): ConsumedRecipeSnapshot => ({ baseMealId: "recipe:r", title: "Recipe", components: [line("Recipe", kcal)] });
const store = (days: Record<string, StoredDay> = {}, effectiveFrom?: string): Store => {
  const s = defaultStore(); s.days = days;
  if (effectiveFrom) s.settings = { ...s.settings, activeTargetProfile: { revision: 1, rev: 1, effectiveFrom,
    training: DAY, rest: DAY, pins: { trainingKcal: null, restKcal: null, proteinG: null } } as never };
  return s;
};
const buildDays = (s: Store, opts: Partial<Parameters<typeof buildTrendDays>[0]> = {}): TrendDay[] =>
  buildTrendDays({ store: s, today: TODAY, dates: windowDates(TODAY, 28), cups: null, waterGoal: null, health: null, ...opts });
const evDays = (stored: StoredDay, n = 1) => buildTrendDays({ store: { ...account(), days: { [stored.date]: stored } },
  today: "2026-10-08", dates: n === 1 ? [stored.date] : windowDates(DATE, n), cups: null, waterGoal: null, health: null });

describe("dates, intake, targets, health, water, weekly means, and progress", () => {
  it("handles dates, gaps, recipes, partials, undescribed slots, and slot-filed logs", () => {
    expect([isoShift("2026-10-01", -1), weekdayShort(TODAY), windowDates(TODAY, 3)])
      .toEqual(["2026-09-30", "Mon", ["2026-10-17", "2026-10-18", "2026-10-19"]]);
    expect([dayIntake(undefined), dayIntake({ date: END, notes: { "meal-1": "x" } }),
      buildDays(store({ [END]: { date: END, gut: "good" } })).find((d) => d.date === END)?.kcal]).toEqual([null, null, null]);
    const withRecipe: StoredDay = { date: END, extras: [measuredEntry("a", 500, 30)],
      eaten: { "meal-1": `${END}T08:00:00Z` }, consumedSlots: { "meal-1": { baseMealId: "recipe:x", title: "Oats",
        components: [{ name: "Oats", qty: 1, unit: "cup", role: "carb", macros: { kcal: 300, protein: 10, carbs: 50, fat: 5 } }] } } };
    expect([dayIntake(withRecipe),
      dayIntake({ date: "d", extras: [measuredEntry("a", 400, 20, { nutritionPartial: true })] })?.partial,
      dayIntake({ date: "d", eaten: { "meal-2": `${END}T12:00:00Z` } }),
      dayIntake({ date: "d", extras: [measuredEntry("a", 600, 30, { slot: "meal-1" })], eaten: { "meal-1": `${END}T08:00:00Z` } })])
      .toEqual([{ kcal: 800, protein: 40, partial: false, proteinPartial: false }, true,
        { kcal: null, protein: null, partial: true, proteinPartial: true },
        { kcal: 600, protein: 30, partial: false, proteinPartial: false }]);
  });

  it("applies targets from first revision, marks today partial, converts health/water, and computes weekly/progress/labels", () => {
    const rev = buildDays(store({}, "2026-10-10"));
    expect([rev.find((d) => d.date === "2026-10-09")?.kcalTarget, rev.find((d) => d.date === "2026-10-10")?.kcalTarget,
      buildDays(store()).every((d) => d.kcalTarget === null)]).toEqual([null, 2000, true]);
    expect([buildDays(store({ [TODAY]: { date: TODAY, extras: [measuredEntry("a", 500)] } })).at(-1),
      buildDays(store({ [TODAY]: { date: TODAY, extras: [measuredEntry("a", 500)], dayCompleteAt: "x" } })).at(-1)?.intakePartial])
      .toEqual([expect.objectContaining({ today: true, kcal: 500, intakePartial: true }), false]);
    const wDays = buildDays(store(), { health: [healthRow(END, { body_mass_kg: 70 })] });
    const water = dailyPoints(buildDays(store(), { cups: new Map([["2026-10-17", 0], [END, 6]]), waterGoal: () => 8 }), "water");
    expect([dailyPoints(wDays, "weight", "lb").at(-2)?.value, dailyPoints(wDays, "weight", "kg").at(-2)?.value,
      dailyPoints(wDays, "weight", "lb").at(-1)?.value, water.slice(-3).map((p) => p.value), water.at(-1)?.target])
      .toEqual([154.3, 70, null, [0, 6, null], 8]);
    const weeks = weeklyPoints(buildDays(store({ "2026-10-13": { date: "2026-10-13", extras: [measuredEntry("a", 1800)] },
      "2026-10-14": { date: "2026-10-14", extras: [measuredEntry("b", 2200)] } })), "kcal");
    expect([weeks.length, weeks[0], weeks.at(-1)]).toEqual([4, expect.objectContaining({ value: null, days: 0 }),
      expect.objectContaining({ date: "2026-10-13", end: TODAY, value: 2000, days: 2, span: 7 })]);
    const daysIn: Record<string, StoredDay> = { "2026-10-16": { date: "2026-10-16", extras: [measuredEntry("a", 1950)] },
      "2026-10-17": { date: "2026-10-17", extras: [measuredEntry("b", 2500)] },
      [END]: { date: END, extras: [measuredEntry("c", 1000, 10, { nutritionPartial: true })] } };
    const days = buildDays(store(daysIn, "2026-09-01"));
    expect([goalProgress(dailyPoints(days, "kcal"), "kcal"), goalProgress(dailyPoints(buildDays(store(daysIn)), "kcal"), "kcal"),
      sevenDayMean(days, "kcal"), formatMetric("kcal", 1840), formatMetric("sleep", 440),
      formatMetric("water", 8, { waterUnit: "cups" })])
      .toEqual([{ met: 1, of: 2 }, null, 2225, "1,840 kcal", "7h 20m", "8 cups"]);
  });
});

describe("stored evidence parity (DATA-3) and unmeasured macros (DATA-4)", () => {
  it.each([
    ["hand-edited meal + extra", { itemOverrides: { "meal-2": saved(500) } }, 700],
    ["followPlan snapshot + extra", { itemOverrides: { "meal-2": saved(500, "Plan", { followPlan: true }) } }, 200],
    ["time-only shell + extra", { itemOverrides: { "meal-2": saved(0, "Plan", { followPlan: true, time: "13:00" }) } }, 200],
    ["recipe behind logged shell", { consumedSlots: { "meal-2": recipe(500) },
      itemOverrides: { "meal-2": saved(0, EATEN_LOGGED_NAME) } }, 200],
    ["recipe + separate log", { consumedSlots: { "meal-2": recipe(500) } }, 700],
  ] as const)("matches Today for %s", (_label, extra, want) => {
    const stored: StoredDay = { date: DATE, eaten: eatenAt("meal-2"), extras: [dayEntry("extra", [food()], "meal-2")], ...extra };
    const s = account(); s.days[DATE] = stored;
    const weekly = dayIntake(stored);
    expect({ today: Math.round(build(s).day.consumed.kcal),
      weekly: weekly && { value: weekly.kcal, partial: weekly.partial }, coach: dayMacroIntake(stored)?.kcal })
      .toEqual({ today: want, weekly: { value: want, partial: false }, coach: { value: want, partial: false } });
  });

  it("keeps undescribed slots, unmeasured/zero/partial macros, pulled empty snapshots, and no-energy items honest", () => {
    const floor: StoredDay = { date: DATE, eaten: eatenAt("meal-2"), extras: [dayEntry("extra", [food()], "meal-1")] };
    const onlyE: StoredDay = { date: DATE, extras: [dayEntry("extra", [noProtein()])] };
    const [ed] = evDays(onlyE);
    const week = evDays(onlyE, 7);
    const zero = food(); (zero.snapshot as Record<string, unknown>).protein = { amount: 0, unit: "g", basis: "per_100g" };
    const part = food(); (part.snapshot as Record<string, unknown>).protein = { amount: 10.6, unit: "g", basis: "per_100g" };
    const legacy: LoggedItem = { ...food(), snapshot: {} as LoggedItem["snapshot"] };
    const unknown = { kcal: null, partial: true, protein: null, proteinPartial: true };
    const noE: StoredDay = { date: DATE, extras: [dayEntry("a", [item({ legacyKcal: 0 })])] };
    const [nd] = evDays(noE);
    expect([dayIntake(floor), dayMacroIntake(floor)?.kcal, dayMacroIntake(onlyE)?.protein.value, dayIntake(onlyE), ed,
      dailyPoints([ed], "protein")[0], dailyPoints([ed], "kcal")[0], weeklyPoints(week, "protein")[0],
      weeklyPoints(week, "kcal")[0]]).toMatchObject([
      { kcal: 200, partial: true }, { value: 200, partial: true }, null,
      { kcal: 200, partial: false, protein: null, proteinPartial: true },
      { kcal: 200, intakePartial: false, protein: null, proteinPartial: true },
      { value: null, partial: true, days: 0 }, { value: 200, partial: false, days: 1 },
      { value: null, partial: true, days: 0 }, { value: 200, partial: false, days: 1 },
    ]);
    expect([dayIntake({ date: DATE, extras: [dayEntry("a", [food()]), dayEntry("b", [noProtein()])] }),
      dayIntake({ date: DATE, extras: [dayEntry("a", [zero])] }), evDays({ date: DATE, extras: [dayEntry("a", [zero])] })[0],
      dayIntake({ date: DATE, extras: [dayEntry("a", [legacy])] }), dayIntake({ date: DATE, extras: [dayEntry("a", undefined)] }),
      dayIntake({ date: DATE, extras: [dayEntry("a", [part]), dayEntry("b", [noProtein()])] }),
      dayIntake({ date: DATE, extras: [dayEntry("a", [part])] }), dayIntake(noE), nd,
      streak("on_plan", [{ ...nd, kcalTarget: 2000, today: false }]).days]).toMatchObject([
      { protein: 25, proteinPartial: true }, { protein: 0, proteinPartial: false }, { protein: 0, proteinPartial: false },
      unknown, unknown, { protein: 10, proteinPartial: true }, { protein: 11, proteinPartial: false },
      { kcal: null, partial: true }, { kcal: null, intakePartial: true, protein: 25, proteinPartial: false }, 0,
    ]);
    const pulled = (id: string, snapshot: Record<string, unknown>) => ({ id, local_date: DATE,
      eaten_at: `${DATE}T12:00:00.000Z`, slot: "meal-2", title: "Bowl", rev: 1, deleted_at: null,
      items: [{ id: `${id}-i`, seq: 1, food_ref_id: "ref", grams: 100, qty: 100, unit: "g", snapshot }] });
    const empty = projectPulledEntry({}, "e1", pulled("e1", {}))[DATE];
    const both = projectPulledEntry({ [DATE]: empty! }, "e2",
      pulled("e2", { energy_kcal: { amount: 200, unit: "kcal" }, protein: { amount: 20, unit: "g" } }))[DATE];
    expect([empty?.extras?.length, dayIntake(empty), dayMacroIntake(empty)?.kcal, both?.extras?.length, dayIntake(both)])
      .toEqual([1, unknown, { value: null, partial: true }, 2, { kcal: 200, partial: true, protein: 20, proteinPartial: true }]);
  });
});

describe("insights and streaks", () => {
  it("reports sleep, protein, weekend, and sorted capped insights without medical wording, plus streaks", () => {
    const pDays = trendDays(END, 10, (i) => ({ dayType: i < 5 ? "training-10" : "rest", proteinTarget: 140,
      protein: i < 5 ? 150 : 100 }));
    const wk = trendDays(END, 14, (_i, date) =>
      ({ kcal: ["2026-10-10", "2026-10-11", "2026-10-17", "2026-10-18"].includes(date) ? 2600 : 2000 }));
    const all = trendDays(END, 21, (i) => ({ sleepMin: i % 2 ? 360 : 480, kcal: i % 2 ? 2600 : 2000,
      activeKcal: i % 2 ? 600 : 200, dayType: i % 3 ? "rest" : "training-10", proteinTarget: 140,
      protein: i % 3 ? 100 : 150 }));
    const sleep = (n: number, kcalHi: number, partial = false) =>
      sleepIntake(trendDays(END, n, (i) => ({ sleepMin: i % 2 ? 360 : 480, kcal: i % 2 ? kcalHi : 2000,
        intakePartial: partial && i % 2 === 1 })));
    const found = insights(all);
    expect([sleep(12, 2400)?.text, sleep(5, 2400), sleep(12, 2050), sleep(12, 2400, true), proteinTraining(pDays)?.text,
      proteinTraining(trendDays(END, 10, (i) => ({ dayType: i < 5 ? "training-10" : "rest", protein: 150 }))),
      proteinTraining(pDays.map((d, i) => ({ ...d, proteinPartial: i >= 5 }))), weekendIntake(wk)?.text,
      found.length <= 3, Boolean(activeIntake(all))]).toEqual([
      "After shorter sleep you ate about 20% more (12 days).", null, null, null,
      "Protein reached its target on 5 of 5 training days and 0 of 5 rest days.", null, null,
      "On weekends you ate about 30% more than on weekdays (14 days).", true, true]);
    expect(found.map((i) => i.strength)).toEqual([...found.map((i) => i.strength)].sort((a, b) => b - a));
    for (const i of found) expect(i.text).not.toMatch(/should|risk|health|disease|diet/i);
    const water = streak("water", trendDays(TODAY, 7, () => ({ cups: 9, waterGoal: 8 })));
    expect([streak("fully_logged", trendDays(TODAY, 10, (i) => ({ fullyLogged: i >= 6 && i < 9 }))),
      streak("fully_logged", trendDays(TODAY, 5, (i) => ({ fullyLogged: i >= 2 }))).days,
      streak("on_plan", trendDays(TODAY, 6, (i) => ({ kcalTarget: 2000, kcal: i === 2 ? null : 2050,
        intakePartial: i === 5 }))).days,
      streak("on_plan", trendDays(TODAY, 4, () => ({ kcalTarget: 2000, kcal: 2400 }))).days,
      water, streakFigure(water), streaks(trendDays(TODAY, 7, () => ({ fullyLogged: true }))).map((s) => s.kind)])
      .toEqual([{ kind: "fully_logged", days: 3, capped: false }, 3, 2, 0,
        { kind: "water", days: 7, capped: true }, "7+", ["fully_logged"]]);
  });
});

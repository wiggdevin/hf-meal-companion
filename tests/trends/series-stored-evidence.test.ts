/**
 * The weekly trend and the coach chart count an eaten slot by the same stored evidence Today does
 * (DATA-3), and an unmeasured macro stays unknown rather than an exact 0 (DATA-4). Each DATA-3 case
 * is checked against the real `resolveDay` total, not against a reading of the rule.
 */
import { describe, expect, it } from "vitest";
import { account, build, DATE, eatenAt, entry, item, line, saved } from "@/lib/rebalance/__fixtures__/days";
import { projectPulledEntry } from "@/lib/log/pulled-entry";
import { buildTrendDays, dailyPoints, dayIntake, dayMacroIntake, weeklyPoints, windowDates } from "@/lib/trends/series";
import { streak } from "@/lib/trends/streaks";
import { EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import type { ConsumedRecipeSnapshot, LoggedItem, StoredDay } from "@/lib/types";

const TODAY = "2026-10-08";
const food = (): LoggedItem => item({ reported: 200, legacyKcal: 200 });
const recipe = (kcal: number): ConsumedRecipeSnapshot =>
  ({ baseMealId: "recipe:r", title: "Recipe", components: [line("Recipe", kcal)] });

/** Today's total for the stored day, and both trend reducers' energy for it. */
function totals(stored: StoredDay) {
  const store = account();
  store.days[DATE] = stored;
  const { day } = build(store);
  const weekly = dayIntake(stored);
  return { today: Math.round(day.consumed.kcal), weekly: weekly && { value: weekly.kcal, partial: weekly.partial },
    coach: dayMacroIntake(stored)?.kcal };
}

describe("an eaten slot counts by the stored evidence Today uses (DATA-3)", () => {
  it("a hand-edited eaten meal and an extra filed under it both count, as on Today", () => {
    const { today, weekly, coach } = totals({ date: DATE, eaten: eatenAt("meal-2"),
      itemOverrides: { "meal-2": saved(500) }, extras: [entry("extra", [food()], "meal-2")] });
    expect(today).toBe(700);
    expect(weekly).toEqual({ value: 700, partial: false });
    expect(coach).toEqual({ value: 700, partial: false });
  });

  it("a time-edit plan snapshot with a log under the slot counts the log only", () => {
    const { today, weekly, coach } = totals({ date: DATE, eaten: eatenAt("meal-2"),
      itemOverrides: { "meal-2": saved(500, "Plan", { followPlan: true }) },
      extras: [entry("extra", [food()], "meal-2")] });
    expect(today).toBe(200);
    expect(weekly).toEqual({ value: 200, partial: false });
    expect(coach).toEqual({ value: 200, partial: false });
  });

  it("a time-only shell covered by a log adds zero and is not a floor", () => {
    const { today, weekly, coach } = totals({ date: DATE, eaten: eatenAt("meal-2"),
      itemOverrides: { "meal-2": saved(0, "Plan", { followPlan: true, time: "13:00" }) },
      extras: [entry("extra", [food()], "meal-2")] });
    expect(today).toBe(200);
    expect(weekly).toEqual({ value: 200, partial: false });
    expect(coach).toEqual({ value: 200, partial: false });
  });

  it("a recipe snapshot behind the logged shell counts the log only", () => {
    const { today, weekly, coach } = totals({ date: DATE, eaten: eatenAt("meal-2"),
      consumedSlots: { "meal-2": recipe(500) },
      itemOverrides: { "meal-2": saved(0, EATEN_LOGGED_NAME) },
      extras: [entry("extra", [food()], "meal-2")] });
    expect(today).toBe(200);
    expect(weekly).toEqual({ value: 200, partial: false });
    expect(coach).toEqual({ value: 200, partial: false });
  });

  it("an eaten recipe snapshot and a separate log under the slot both count, as on Today", () => {
    const { today, weekly, coach } = totals({ date: DATE, eaten: eatenAt("meal-2"),
      consumedSlots: { "meal-2": recipe(500) }, extras: [entry("extra", [food()], "meal-2")] });
    expect(today).toBe(700);
    expect(weekly).toEqual({ value: 700, partial: false });
    expect(coach).toEqual({ value: 700, partial: false });
  });

  it("an undescribed eaten slot with no log is still a floor", () => {
    const stored: StoredDay = { date: DATE, eaten: eatenAt("meal-2"), extras: [entry("extra", [food()], "meal-1")] };
    expect(dayIntake(stored)).toMatchObject({ kcal: 200, partial: true });
    expect(dayMacroIntake(stored)?.kcal).toEqual({ value: 200, partial: true });
  });
});

describe("an unmeasured macro is unknown, never an exact 0 (DATA-4)", () => {
  const noProtein = (): LoggedItem => {
    const row = food();
    delete (row.snapshot as Record<string, unknown>).protein;
    return row;
  };
  const days = (stored: StoredDay) => buildTrendDays({ store: { ...account(), days: { [stored.date]: stored } },
    today: TODAY, dates: [stored.date], cups: null, waterGoal: null, health: null });

  it("weekly protein stays unknown when only energy was measured", () => {
    const stored: StoredDay = { date: DATE, extras: [entry("extra", [noProtein()])] };
    expect(dayMacroIntake(stored)?.protein.value).toBeNull();
    expect(dayIntake(stored)).toEqual({ kcal: 200, partial: false, protein: null, proteinPartial: true });
    const [day] = days(stored);
    expect(day).toMatchObject({ kcal: 200, intakePartial: false, protein: null, proteinPartial: true });
    expect(dailyPoints([day], "protein")[0]).toMatchObject({ value: null, partial: true, days: 0 });
    expect(dailyPoints([day], "kcal")[0]).toMatchObject({ value: 200, partial: false, days: 1 });
  });

  it("protein measured on one food and missing on another is a floor of the measured part", () => {
    const stored: StoredDay = { date: DATE, extras: [entry("a", [food()]), entry("b", [noProtein()])] };
    expect(dayIntake(stored)).toMatchObject({ protein: 25, proteinPartial: true });
  });

  it("a measured zero stays an exact 0", () => {
    const zero = food();
    (zero.snapshot as Record<string, unknown>).protein = { amount: 0, unit: "g", basis: "per_100g" };
    const stored: StoredDay = { date: DATE, extras: [entry("a", [zero])] };
    expect(dayIntake(stored)).toMatchObject({ protein: 0, proteinPartial: false });
    expect(days(stored)[0]).toMatchObject({ protein: 0, proteinPartial: false });
  });

  it("a legacy item's or entry's display macros are not measured intake (Phase 19 rule)", () => {
    const legacy: LoggedItem = { ...food(), snapshot: {} as LoggedItem["snapshot"] };
    const unknown = { kcal: null, partial: true, protein: null, proteinPartial: true };
    expect(dayIntake({ date: DATE, extras: [entry("a", [legacy])] })).toEqual(unknown);
    expect(dayIntake({ date: DATE, extras: [entry("a", undefined)] })).toEqual(unknown);
  });

  it("a pulled entry whose item has an empty snapshot is unknown, and a floor beside a measured one", () => {
    const pulled = (id: string, snapshot: Record<string, unknown>) => ({
      id, local_date: DATE, eaten_at: `${DATE}T12:00:00.000Z`, slot: "meal-2", title: "Bowl", rev: 1,
      deleted_at: null, items: [{ id: `${id}-i`, seq: 1, food_ref_id: "ref", grams: 100, qty: 100, unit: "g", snapshot }],
    });
    const empty = projectPulledEntry({}, "e1", pulled("e1", {}))[DATE];
    expect(empty?.extras).toHaveLength(1);
    expect(dayIntake(empty)).toEqual({ kcal: null, partial: true, protein: null, proteinPartial: true });
    expect(dayMacroIntake(empty)?.kcal).toEqual({ value: null, partial: true });
    const measured = { energy_kcal: { amount: 200, unit: "kcal" }, protein: { amount: 20, unit: "g" } };
    const both = projectPulledEntry({ [DATE]: empty! }, "e2", pulled("e2", measured))[DATE];
    expect(both?.extras).toHaveLength(2);
    expect(dayIntake(both)).toEqual({ kcal: 200, partial: true, protein: 20, proteinPartial: true });
  });

  it("a floor rounds down, never claiming more than was measured", () => {
    const part = food();
    (part.snapshot as Record<string, unknown>).protein = { amount: 10.6, unit: "g", basis: "per_100g" };
    const stored: StoredDay = { date: DATE, extras: [entry("a", [part]), entry("b", [noProtein()])] };
    expect(dayIntake(stored)).toMatchObject({ protein: 10, proteinPartial: true });
    expect(dayIntake({ date: DATE, extras: [entry("a", [part])] })).toMatchObject({ protein: 11, proteinPartial: false });
  });

  it("a four-week point with food logged but no protein measured stays a partial gap", () => {
    const dates = windowDates(DATE, 7);
    const store = { ...account(), days: { [DATE]: { date: DATE, extras: [entry("a", [noProtein()])] } } };
    const week = buildTrendDays({ store, today: TODAY, dates, cups: null, waterGoal: null, health: null });
    expect(weeklyPoints(week, "protein")[0]).toMatchObject({ value: null, partial: true, days: 0 });
    expect(weeklyPoints(week, "kcal")[0]).toMatchObject({ value: 200, partial: false, days: 1 });
  });

  it("a food with no energy measurement is unknown energy and never on plan", () => {
    const noEnergy = item({ legacyKcal: 0 });
    const stored: StoredDay = { date: DATE, extras: [entry("a", [noEnergy])] };
    expect(dayIntake(stored)).toMatchObject({ kcal: null, partial: true });
    const [day] = days(stored);
    expect(day).toMatchObject({ kcal: null, intakePartial: true, protein: 25, proteinPartial: false });
    const judged = { ...day, kcalTarget: 2000, today: false };
    expect(streak("on_plan", [judged]).days).toBe(0);
  });
});

import type { DailyHealthRow } from "@/lib/health/contract";
import type { TrendDay } from "@/lib/trends/series";
import { isoShift, weekdayShort } from "@/lib/trends/series";
import type { LoggedFood } from "@/lib/types";

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** A plain day with nothing recorded. */
export function blankDay(date: string, over: Partial<TrendDay> = {}): TrendDay {
  return { date, weekday: WEEKDAY[weekdayShort(date)], today: false, dayType: "rest", kcal: null, protein: null,
    intakePartial: false, proteinPartial: false, kcalTarget: null, proteinTarget: null, fullyLogged: false, cups: null,
    waterGoal: null, sleepMin: null, activeKcal: null, steps: null, weightKg: null, ...over };
}

/** `n` days ending on `end` (the last is today), each shaped by `shape(index, date)`. */
export function trendDays(end: string, n: number, shape: (i: number, date: string) => Partial<TrendDay>): TrendDay[] {
  return Array.from({ length: n }, (_, i) =>
    blankDay(isoShift(end, i - (n - 1)), { today: i === n - 1, ...shape(i, isoShift(end, i - (n - 1))) }));
}

export const healthRow = (date: string, over: Partial<DailyHealthRow> = {}): DailyHealthRow => ({
  local_date: date, steps: null, active_kcal: null, sleep_minutes: null, body_mass_kg: null, sources: [],
  resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, provenance: {}, ...over,
});

export function measuredEntry(id: string, kcal: number, protein = 20, over: Partial<LoggedFood> = {}): LoggedFood {
  const macros = { kcal, protein, carbs: 10, fat: 5 };
  const snapshot = { energy_kcal: { amount: kcal, unit: "kcal" }, protein: { amount: protein, unit: "g" } };
  return { id, foodId: "f", name: "Pasta", portionLabel: "1 plate", qty: 1, grams: 300, macros,
    items: [{ id: `${id}-i`, seq: 1, food_ref_id: "ref", grams: 300, qty: 300, unit: "g",
      snapshot: snapshot as never, foodId: "f", name: "Pasta", portionLabel: "300 g", macros }],
    at: "2026-10-18T13:00:00Z", ...over };
}

/** Macro energy shares, logged-meal timeline, and trailing range averages for Today overview. */
import { dayHasPartialNutrition } from "@/lib/resolve";
import { shiftCalendarDay } from "@/lib/today/calendar";
import type { TodayLive } from "@/lib/today/resolve-inputs";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import type { Macros, ResolvedDay, Store } from "@/lib/types";

export type Range = "Day" | "Week" | "Month";

export function macroShares({ protein, carbs, fat }: Macros) {
  const energy = [protein * 4, carbs * 4, fat * 9];
  const total = energy.reduce((s, v) => s + v, 0);
  if (!total) return [];
  const exact = energy.map((v) => (v * 100) / total);
  const shares = exact.map(Math.floor);
  const left = 100 - shares.reduce((a, b) => a + b, 0);
  for (const i of [0, 1, 2].sort((a, b) => (exact[b] - shares[b]) - (exact[a] - shares[a])).slice(0, left)) shares[i]++;
  return shares;
}

export const loggedMeals = (day: ResolvedDay) => [
  ...day.slots.filter((s) => s.eaten).map((s) => ({ key: s.slot, name: s.meal?.name ?? s.label, time: s.eatenAt, kcal: s.macros.kcal, slot: s.slot, entry: null, partial: false })),
  ...day.extras.map((e) => ({ key: e.id, name: e.name, time: e.at, kcal: e.macros.kcal, slot: null, entry: e.id, partial: e.nutritionPartial })),
].sort((a, b) => (b.time ?? "").localeCompare(a.time ?? ""));

export function loggedRange(range: Range, day: ResolvedDay, store: Store, live: TodayLive) {
  const length = range === "Day" ? 1 : range === "Week" ? 7 : 30;
  const days: ResolvedDay[] = [];
  for (let i = 0; i < length; i++) {
    const date = shiftCalendarDay(day.date, -i);
    const stored = store.days[date];
    if (i && !stored?.extras?.length && !Object.keys(stored?.eaten ?? {}).length) continue;
    const resolved = i ? resolveStripDay(store, date, live) : day;
    if (range === "Day" || resolved.extras.length || resolved.slots.some((s) => s.eaten)) days.push(resolved);
  }
  const mean = (key: keyof Macros) => days.reduce((s, d) => s + d.consumed[key], 0) / Math.max(1, days.length);
  return {
    count: days.length, partial: days.some(dayHasPartialNutrition),
    macros: { kcal: mean("kcal"), protein: mean("protein"), carbs: mean("carbs"), fat: mean("fat") },
  };
}

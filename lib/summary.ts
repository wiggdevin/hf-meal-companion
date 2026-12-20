/** Pure weekly summary stats and plain-text share block over resolved days. */
import type { ResolvedDay, SlotId } from "./types";
import { APP_NAME } from "@/lib/brand";
const MEAL_SLOTS: SlotId[] = ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const OVER_TARGET_RATIO = 1.1;
const partsOf = (dateStr: string) => {
  const [y, m, d] = dateStr.split("-").map(Number);
  return { y, m, d };
};
const weekdayAbbrev = (dateStr: string): string => {
  const { y, m, d } = partsOf(dateStr);
  return WEEKDAYS[new Date(y, m - 1, d).getDay()];
};
const formatDateRange = (startDate: string, endDate: string): string => {
  const s = partsOf(startDate);
  const e = partsOf(endDate);
  const startLabel = `${MONTHS[s.m - 1]} ${s.d}`;
  if (s.y !== e.y) return `${startLabel}, ${s.y}–${MONTHS[e.m - 1]} ${e.d}, ${e.y}`;
  return s.m !== e.m ? `${startLabel}–${MONTHS[e.m - 1]} ${e.d}` : `${startLabel}–${e.d}`;
};
const average = (nums: number[]) => (nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0);
const formatThousands = (n: number): string => {
  const rounded = Math.round(n);
  return (rounded < 0 ? "-" : "") + Math.abs(rounded).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
};
export const formatWeight = (lb: number): string => lb.toFixed(1);
export type WeekStats = {
  rangeLabel: string;
  meals: { hit: number; total: number; pct: number } | null;
  protein: { avg: number; target: number } | null;
  calories: { avg: number; target: number } | null;
  proteinHitRate: { met: number; total: number; pct: number } | null;
  gut: { good: number; iffy: number; flare: number } | null;
  weight: { first: number; last: number; count: number } | null;
  floorDays: { count: number; days: string[] };
  overTargetDays: string[];
  missed: string[];
};
export function computeWeekStats(weekDays: ResolvedDay[], today: string): WeekStats {
  if (!weekDays.length) {
    return {
      rangeLabel: "", meals: null, protein: null, calories: null, proteinHitRate: null,
      gut: null, weight: null, floorDays: { count: 0, days: [] }, overTargetDays: [], missed: [],
    };
  }
  const rangeLabel = formatDateRange(weekDays[0].date, weekDays[weekDays.length - 1].date);
  const scoreableDays = weekDays.filter((d) => d.date < today);
  const targetDays = scoreableDays.filter(
    (d): d is ResolvedDay & { targets: NonNullable<ResolvedDay["targets"]> } => d.targets !== null,
  );
  const mealSlots = scoreableDays.flatMap((d) => d.slots.filter((s) => MEAL_SLOTS.includes(s.slot)));
  const hitMeals = mealSlots.filter((s) => s.eaten).length;
  const metProtein = targetDays.filter((d) => d.consumed.protein >= d.targets.protein).length;
  const gut = { good: 0, iffy: 0, flare: 0 };
  for (const d of weekDays) if (d.gut) gut[d.gut] += 1;
  const weighIns = weekDays.filter((d): d is ResolvedDay & { weightLb: number } => d.weightLb != null);
  const floorDayList = weekDays.filter((d) => d.isFloorDay);
  return {
    rangeLabel,
    meals: mealSlots.length ? { hit: hitMeals, total: mealSlots.length, pct: Math.round((hitMeals / mealSlots.length) * 100) } : null,
    protein: targetDays.length ? { avg: Math.round(average(targetDays.map((d) => d.consumed.protein))), target: Math.round(average(targetDays.map((d) => d.targets.protein))) } : null,
    calories: targetDays.length ? { avg: Math.round(average(targetDays.map((d) => d.consumed.kcal))), target: Math.round(average(targetDays.map((d) => d.targets.kcal))) } : null,
    proteinHitRate: targetDays.length ? { met: metProtein, total: targetDays.length, pct: Math.round((metProtein / targetDays.length) * 100) } : null,
    gut: gut.good + gut.iffy + gut.flare > 0 ? gut : null,
    weight: weighIns.length ? { first: weighIns[0].weightLb, last: weighIns[weighIns.length - 1].weightLb, count: weighIns.length } : null,
    floorDays: { count: floorDayList.length, days: floorDayList.map((d) => weekdayAbbrev(d.date)) },
    overTargetDays: targetDays.filter((d) => d.targets.kcal > 0 && d.consumed.kcal > d.targets.kcal * OVER_TARGET_RATIO).map((d) => weekdayAbbrev(d.date)),
    missed: scoreableDays.flatMap((d) => d.slots.filter((s) => MEAL_SLOTS.includes(s.slot) && !s.eaten).map((s) => `${weekdayAbbrev(d.date)} ${s.label}`)),
  };
}
export function generateWeekSummary(weekDays: ResolvedDay[], today: string): string {
  const s = computeWeekStats(weekDays, today);
  if (!s.rangeLabel) return "";
  const lines: string[] = [`${APP_NAME} — ${s.rangeLabel}`];
  if (s.meals) lines.push(`Meals hit: ${s.meals.hit}/${s.meals.total} (${s.meals.pct}%)`);
  if (s.protein) lines.push(`Protein: avg ${s.protein.avg}g (target ${s.protein.target})`);
  if (s.calories) lines.push(`Calories: avg ${formatThousands(s.calories.avg)} (target ${formatThousands(s.calories.target)})`);
  if (s.gut) lines.push(`Gut: ${s.gut.good} good, ${s.gut.iffy} iffy, ${s.gut.flare} flare`);
  if (s.weight) {
    lines.push(s.weight.count === 1 ? `Weight: ${formatWeight(s.weight.first)} lb`
      : `Weight: ${formatWeight(s.weight.first)} → ${formatWeight(s.weight.last)} lb`);
  }
  lines.push(`Floor days used: ${s.floorDays.count}${s.floorDays.days.length ? ` (${s.floorDays.days.join(", ")})` : ""}`);
  if (s.missed.length) lines.push(`Missed: ${s.missed.join(", ")}`);
  return lines.join("\n");
}

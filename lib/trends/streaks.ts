// Pure streaks over TrendDays; an open today neither increments nor breaks a streak.
import { metGoal, type TrendDay } from "@/lib/trends/series";

type StreakKind = "on_plan" | "fully_logged" | "water";
export type Streak = { kind: StreakKind; days: number; capped: boolean };
export const STREAK_LABEL: Record<StreakKind, string> = { on_plan: "On plan", fully_logged: "Fully logged", water: "Water goal" };
export const STREAK_MEANS: Record<StreakKind, string> = {
  on_plan: "days in a row within 10% of your calorie target",
  fully_logged: "days in a row marked fully logged",
  water: "days in a row at your water goal",
};
export const streakFigure = (s: Streak): string => `${s.days}${s.capped ? "+" : ""}`;

export function qualifies(kind: StreakKind, day: TrendDay): boolean | null {
  if (kind === "fully_logged") return day.fullyLogged;
  if (kind === "on_plan") return day.kcal === null || day.kcalTarget === null || day.kcalTarget <= 0 || day.intakePartial ? null : metGoal("kcal", day.kcal, day.kcalTarget);
  return day.cups === null || day.waterGoal === null || day.waterGoal <= 0 ? null : day.cups >= day.waterGoal;
}

export function streak(kind: StreakKind, days: TrendDay[]): Streak {
  let end = days.length - 1;
  if (end >= 0 && days[end].today && qualifies(kind, days[end]) !== true) end -= 1;
  let count = 0;
  for (let i = end; i >= 0; i -= 1) {
    if (qualifies(kind, days[i]) !== true) return { kind, days: count, capped: false };
    count += 1;
  }
  return { kind, days: count, capped: count > 0 && count === end + 1 };
}

export function streaks(days: TrendDay[]): Streak[] {
  const out: Streak[] = [];
  if (days.some((d) => d.kcalTarget !== null)) out.push(streak("on_plan", days));
  out.push(streak("fully_logged", days));
  if (days.some((d) => d.waterGoal !== null)) out.push(streak("water", days));
  return out;
}

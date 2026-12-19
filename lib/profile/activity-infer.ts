import type { ActivityLevel } from "../types";

export const DAILY_MOVEMENTS = ["mostly_sitting", "feet_some", "feet_most", "hard_work"] as const;
export type DailyMovement = (typeof DAILY_MOVEMENTS)[number];
const TABLE: Readonly<Record<DailyMovement, readonly [ActivityLevel, ActivityLevel, ActivityLevel, ActivityLevel]>> = {
  mostly_sitting: ["sedentary", "light", "light", "moderate"],
  feet_some: ["light", "light", "moderate", "moderate"],
  feet_most: ["moderate", "moderate", "active", "active"],
  hard_work: ["active", "active", "active", "very_active"],
};

export function inferActivity(input: {
  dailyMovement?: DailyMovement | null; trainingWeekdays?: readonly number[] | null;
}): ActivityLevel {
  const days = new Set((input.trainingWeekdays ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)).size;
  const col = days <= 0 ? 0 : days <= 2 ? 1 : days <= 4 ? 2 : 3;
  return TABLE[input.dailyMovement ?? "mostly_sitting"][col];
}

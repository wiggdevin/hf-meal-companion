/** Pure training-week preview derived from confirmed onboarding goals and workout days.
 * Never recommends or installs a loaded plan under a minor or health/safety hold. */
import { buildProgram, type ProgramDoc } from "@/lib/training/program-builder";
import type { ProgramGoal, ProgramLevel } from "@/lib/training/program-library";
import type { ScheduleCount } from "@/lib/training/schedule";
import type { Equipment } from "@/lib/training/strength-program";
import type { TargetEligibility } from "@/lib/profile/rate-eligibility";
import type { Goal } from "@/lib/types";

export const ONBOARDING_LEVEL_LABEL: Readonly<Record<ProgramLevel, string>> = {
  new: "Starter",
  some: "Steady",
  regular: "Experienced",
};

export type OnboardingTrainingPreviewInput = {
  goal?: Goal;
  /** Sunday = 0 .. Saturday = 6 (nutrition Settings convention). */
  trainingWeekdays: readonly number[];
  noWorkouts?: boolean;
  equipment?: Equipment;
  eligibility: TargetEligibility;
  minor: boolean;
  today: string;
};

/** Converts Sunday=0..Saturday=6 into Monday=0..Sunday=6 sorted ascending. */
export function nutritionToTrainingWeekdays(days: readonly number[]): number[] {
  return [...new Set(
    days
      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      .map((d) => (d + 6) % 7),
  )].sort((a, b) => a - b);
}

function selectTrainingDays(monDays: readonly number[]): { count: ScheduleCount; weekdays: number[] } | null {
  if (monDays.length < 2) return null;
  if (monDays.length <= 4) {
    return { count: monDays.length as ScheduleCount, weekdays: [...monDays] };
  }
  // Spread 4 sessions across their chosen days so recovery days stay built in.
  const picked: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const idx = Math.round((i * (monDays.length - 1)) / 3);
    const day = monDays[idx];
    if (!picked.includes(day)) picked.push(day);
  }
  for (const d of monDays) {
    if (picked.length < 4 && !picked.includes(d)) picked.push(d);
  }
  return { count: 4, weekdays: picked.sort((a, b) => a - b) };
}

function programGoalFor(goal?: Goal): ProgramGoal {
  return goal === "gain_muscle" ? "muscle" : "strength";
}

/** Conservative starting level: never treat general daily movement as lifting experience. */
function programLevelFor(count: ScheduleCount): ProgramLevel {
  return count >= 4 ? "some" : "new";
}

/** Builds a conservative 4-week training preview matching confirmed onboarding choices, or null when withheld. */
export function recommendedOnboardingProgram(input: OnboardingTrainingPreviewInput): ProgramDoc | null {
  if (input.minor || input.eligibility.holds.length > 0 || input.noWorkouts) return null;
  const monDays = nutritionToTrainingWeekdays(input.trainingWeekdays);
  const picked = selectTrainingDays(monDays);
  if (!picked) return null;
  return buildProgram(
    {
      goal: programGoalFor(input.goal),
      level: programLevelFor(picked.count),
      days: picked.count,
      weekdays: picked.weekdays,
      equipment: input.equipment ?? "dumbbells",
      lengthMinutes: 35,
    },
    { today: input.today },
  );
}

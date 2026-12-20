// Pure step-count activity level suggestion eligibility (28-day window, >= 14 days, >= 2 tier shift).
import type { ActivityLevel } from "@/lib/types";

const [ACTIVITY_PROMPT_WINDOW_DAYS, ACTIVITY_PROMPT_MIN_DAYS, DAY_MS] = [28, 14, 86_400_000];
const LEVELS: readonly ActivityLevel[] = ["sedentary", "light", "moderate", "active", "very_active"];

export type PromptDay = { local_date: string; steps: number | null };
export type ActivitySuggestion = { observed: ActivityLevel; saved: ActivityLevel; averageSteps: number; observedDays: number };

export const activityLevelForSteps = (stepsPerDay: number): ActivityLevel =>
  stepsPerDay < 5_000 ? "sedentary" : stepsPerDay < 7_500 ? "light" : stepsPerDay < 10_000 ? "moderate" : stepsPerDay < 12_500 ? "active" : "very_active";
export const activityLevelLabel = (level: ActivityLevel): string => (level === "very_active" ? "very active" : level);
const dayNumber = (date: string) => { const [y, m, d] = date.slice(0, 10).split("-").map(Number); return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS); };

export function activityPromptEligibility(input: {
  days: readonly PromptDay[]; asOf: string; savedActivityLevel: ActivityLevel | null;
  profileComplete: boolean; isSaving: boolean; dismissedUntil: string | null; now: Date;
}): ActivitySuggestion | null {
  if (!input.profileComplete || input.isSaving || input.savedActivityLevel === null) return null;
  if (input.dismissedUntil !== null) {
    const until = Date.parse(input.dismissedUntil);
    if (!Number.isFinite(until) || until > input.now.getTime()) return null;
  }
  const asOfDay = dayNumber(input.asOf);
  const steps = input.days.flatMap((d) => {
    const age = asOfDay - dayNumber(d.local_date);
    return age >= 1 && age <= ACTIVITY_PROMPT_WINDOW_DAYS && typeof d.steps === "number" ? [d.steps] : [];
  });
  if (steps.length < ACTIVITY_PROMPT_MIN_DAYS) return null;
  const averageSteps = steps.reduce((sum, v) => sum + v, 0) / steps.length;
  const observed = activityLevelForSteps(averageSteps);
  return Math.abs(LEVELS.indexOf(observed) - LEVELS.indexOf(input.savedActivityLevel)) < 2
    ? null : { observed, saved: input.savedActivityLevel, averageSteps, observedDays: steps.length };
}

import { APP_NAME } from "@/lib/brand";
import { CLINICIAN_ADVICE_FIRST_NOTE } from "@/lib/policy/profiles/condition-packs";
import { inferActivity, type DailyMovement } from "@/lib/profile/activity-infer";
import { eligibilityFromSafetyAnswers, isMinorOn, type SafetyAnswers, type TargetEligibility } from "@/lib/profile/rate-eligibility";
import type { PaceChoices } from "@/lib/profile/pace";
import type { ActivityLevel, Goal } from "@/lib/types";
import type { PracticeId } from "@/lib/profile/onboarding-prefs-parse";
import type { TasteDislike } from "@/lib/profile/taste";
import type { CuisineKey } from "@/lib/profile/cuisines";

export type SafetyPick = "allergy" | "pregnancy" | "medicine" | "condition" | "clinician_diet";
export type MedicineKind = "glp1" | "warfarin" | "maoi" | "thyroid" | "insulin" | "other";
export type PregnancyAnswer = NonNullable<SafetyAnswers["pregnancy"]>;
export type SafetyRound = { picks: SafetyPick[]; pregnancy: PregnancyAnswer | null; medicines: MedicineKind[]; conditionText: string };
export type WeekAnswer = { trainingWeekdays: number[]; noWorkouts: boolean; dailyMovement: DailyMovement | null; activityOverride: ActivityLevel | null; skipped: boolean };
export type DayAnswer = { mealsPerDay: number | null; firstMealTime: string | null; inUs: boolean };
export type PlanAnswers = {
  week: WeekAnswer | null; safety: SafetyRound | null; paceBp: number | null; goalWeightLb: number | null; day: DayAnswer | null;
  practices?: PracticeId[] | null; dislikes?: TasteDislike[] | null; cuisines?: CuisineKey[] | null;
};
export type PlanNote = { id: string; text: string; change?: "week" | "pace" | "day" | "safety" };

export const emptyPlanAnswers = (): PlanAnswers => ({ week: null, safety: null, paceBp: null, goalWeightLb: null, day: null, practices: null, dislikes: null, cuisines: null });
export const safetyAnswersFrom = (round: SafetyRound | null): SafetyAnswers => round ? {
  pregnancy: round.picks.includes("pregnancy") ? round.pregnancy : null,
  clinicianDiet: round.picks.includes("clinician_diet"),
  conditionText: round.picks.includes("condition") ? round.conditionText.trim() || null : null,
} : {};
export const eligibilityFor = (answers: PlanAnswers): TargetEligibility => eligibilityFromSafetyAnswers(safetyAnswersFrom(answers.safety));
export const takesInsulin = (round: SafetyRound | null): boolean => !!round && round.picks.includes("medicine") && round.medicines.includes("insulin");
export const activityFor = (week: WeekAnswer | null): ActivityLevel => week?.activityOverride ?? inferActivity({
  dailyMovement: week?.dailyMovement ?? null, trainingWeekdays: week?.noWorkouts ? [] : week?.trainingWeekdays ?? [],
});
export const trainingWeekdaysFor = (week: WeekAnswer | null): number[] => (week && !week.noWorkouts ? [...week.trainingWeekdays].sort((a, b) => a - b) : []);
export const isMinor = (birthYear: number | undefined, today: string): boolean => isMinorOn(birthYear ?? null, today);
export const paceBeatNeeded = (pace: PaceChoices | null): boolean => pace?.kind === "choices" || pace?.kind === "minimum";
export function clock12(time: string): string {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}
const ACTIVITY_LABEL: Record<ActivityLevel, string> = { sedentary: "Sedentary", light: "Light", moderate: "Moderate", active: "Active", very_active: "Very active" };
export const activityLabel = (level: ActivityLevel): string => ACTIVITY_LABEL[level];

/** Names every unchosen default and every safety/route note shown on the plan card. */
export function planCardNotes(input: {
  goal: Goal | undefined; answers: PlanAnswers; pace: PaceChoices | null; mealCount: number; firstMealTime: string; eligibility?: TargetEligibility;
}): PlanNote[] {
  const { answers, pace } = input;
  const { week, day } = answers;
  const eligibility = input.eligibility ?? eligibilityFor(answers);
  const held = eligibility.holds.length > 0 || pace?.kind === "held";
  const add = (on: unknown, id: string, text: string, change?: PlanNote["change"]) => (on ? [{ id, text, ...(change ? { change } : {}) }] : []);
  return [
    ...add(!week || week.skipped, "training", "No workout days: every day is planned the same. Add workout days in Settings.", "week"),
    ...add(!week?.activityOverride && (!week || week.skipped || !week.dailyMovement), "activity", `Activity: ${activityLabel(activityFor(week))}. We started your burn estimate low. It adjusts as you log.`, "week"),
    ...add(input.goal === "recomp", "recomp", "Calories stay about where you burn. Protein stays high."),
    ...add(input.goal === "maintain", "maintain", "Calories stay about where you burn."),
    ...add(pace?.kind === "minimum", "minimum", "Your plan stays at your nutrition minimum, about what you burn now. Logging will show what's working."),
    ...add(held && (input.goal === "lose_fat" || input.goal === "gain_muscle"), "held", `Calories stay about where you burn. ${APP_NAME} won't set a loss or gain pace for you.`, "safety"),
    ...add(eligibility.holds.includes("pregnancy") || eligibility.holds.includes("breastfeeding"), "pregnancy", `These numbers don't add pregnancy or breastfeeding needs. ${CLINICIAN_ADVICE_FIRST_NOTE}`),
    ...add(eligibility.holds.includes("kidney"), "kidney", `Protein targets aren't set for kidney disease. ${CLINICIAN_ADVICE_FIRST_NOTE}`),
    ...add(eligibility.holds.includes("eating_disorder"), "eating_disorder", `${APP_NAME} will plan regular, balanced meals. Your treatment team's advice comes first.`),
    ...add(eligibility.holds.includes("clinician_diet"), "clinician_diet", `Your clinician guides calorie changes. ${APP_NAME} will plan meals that fit your rules.`),
    ...add(takesInsulin(answers.safety) && input.goal === "lose_fat" && !held, "insulin", "If you take insulin or a sulfonylurea, check with your clinician before eating less."),
    ...add(!day || day.mealsPerDay === null, "meals", `${input.mealCount} meals a day, set from your calories.`, "day"),
    ...add(!day || day.firstMealTime === null, "first_meal", `First meal at ${clock12(input.firstMealTime)}.`, "day"),
  ];
}

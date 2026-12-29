/** Sole derivation authority for target revisions, pin application, eligibility, floors, and seeds. */
import { adjustCalories, type DayCategory } from "@/lib/scaling";
import { ACTIVITY_MODEL_VERSION, bmr, bmrMethod, deriveTargets, energyProfileFrom, isProfileComplete, isoDay, weightForTargets,
  type EnergyFloorBound } from "@/lib/profile/energy";
import { macroMinimumKcal } from "@/lib/profile/rate-goal";
import { AdultOnlyError, isMinorOn, paceAllowed, standardProtein, type TargetEligibility } from "@/lib/profile/rate-eligibility";
import type { Macros, Settings, TargetPins, TargetRevision, TargetRevisionFloors, TargetSeed, TargetSet, TargetSource } from "@/lib/types";

export type { TargetRevisionFloors } from "@/lib/types";
export const TARGET_FORMULA_NAME = "profile-energy-v1";
export const TARGET_DERIVATION_VERSION = "derive-2026-10-04";
const [KCAL_PER_G_PROTEIN, KCAL_PER_G_CARB, KCAL_PER_G_FAT, PROFILE_FAT_G_MIN, PROFILE_CARB_G_MIN] = [4, 4, 9, 50, 100];
export type DeriveTargetRevisionInput = {
  settings: Settings; latestWeighInKg: number | null; today: string;
  trainingWeekdays: readonly number[]; source?: Extract<TargetSource, "derived" | "manual">;
  eligibility?: TargetEligibility; supersedeForMinor?: boolean;
};

export function eligibleSettings(input: DeriveTargetRevisionInput): Settings {
  const minor = isMinorOn(input.settings.birthYear, input.today) || !!input.eligibility?.minor;
  if (minor && !input.supersedeForMinor) throw new AdultOnlyError();
  return (paceAllowed(input.eligibility) && !minor) || !input.settings.goalRateBpWeek
    ? input.settings : { ...input.settings, goalRateBpWeek: 0 };
}
export const targetSourceFor = (s: Pick<Settings, "trainingKcal" | "restKcal" | "proteinG">): Extract<TargetSource, "derived" | "manual"> =>
  s.trainingKcal !== null || s.restKcal !== null || s.proteinG !== null ? "manual" : "derived";
/**
 * A target that is the person's own: approved, set by hand (a calorie or protein number makes it "manual", own grams too) or
 * from a formula that is not the app's. A weigh-in saves the weight and leaves such a target as it is.
 */
export const isOwnTarget = (t: Partial<Pick<TargetRevision, "source" | "inputs">>): boolean =>
  t.source === "proposal" || t.source === "manual" || (!!t.inputs && t.inputs.formulaName !== TARGET_FORMULA_NAME);
function atRevisionFloors(day: Macros): Macros {
  const carbs = Math.max(day.carbs, PROFILE_CARB_G_MIN);
  const fat = Math.max(day.fat, PROFILE_FAT_G_MIN);
  if (carbs === day.carbs && fat === day.fat) return day;
  return { protein: day.protein, carbs, fat, kcal: day.protein * KCAL_PER_G_PROTEIN + carbs * KCAL_PER_G_CARB + fat * KCAL_PER_G_FAT };
}

function macrosWithPins(base: Macros, category: DayCategory, kcalPin: number | null, proteinPin: number | null): Macros {
  if (kcalPin === null && proteinPin === null) return { ...base };
  const protein = proteinPin ?? base.protein;
  const baseline = { protein, carbs: base.carbs, fat: base.fat, kcal: base.kcal + (protein - base.protein) * KCAL_PER_G_PROTEIN };
  const day = atRevisionFloors(adjustCalories(baseline, kcalPin ?? base.kcal, category).macros);
  // A protein goal such as 130.1 g gives part calories, and a target holds whole ones.
  return { ...day, kcal: Math.round(day.kcal) };
}

function withProteinCap(settings: Settings, eligibility: TargetEligibility | undefined, base: TargetSet): Settings {
  const standard = Math.min(base.training.protein, base.rest.protein);
  return standardProtein(eligibility) && settings.proteinG !== null && settings.proteinG > standard
    ? { ...settings, proteinG: standard } : settings;
}
export const applyTargetPins = (base: TargetSet, pins: TargetPins): TargetSet => ({
  training: macrosWithPins(base.training, "training", pins.trainingKcal, pins.proteinG),
  rest: macrosWithPins(base.rest, "rest", pins.restKcal, pins.proteinG),
});
function effectiveDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || isoDay(value) === null) throw new Error("Target date must be YYYY-MM-DD");
  return new Date(`${value}T12:00:00.000Z`);
}

export function deriveTargetRevisionFromBase(
  input: DeriveTargetRevisionInput, base: TargetSet, formulaName: string, floorsBound: EnergyFloorBound[] = [],
): TargetRevision & { floorsBound: EnergyFloorBound[] } {
  effectiveDate(input.today);
  if (!isProfileComplete(input.settings)) throw new Error("Cannot derive targets from an incomplete profile");
  const weightKg = weightForTargets(input.settings, input.latestWeighInKg);
  if (weightKg === null) throw new Error("Cannot derive targets without a weight");
  const trainingWeekdays = [...new Set(input.trainingWeekdays)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
  const pins: TargetPins = { trainingKcal: input.settings.trainingKcal, restKcal: input.settings.restKcal, proteinG: input.settings.proteinG };
  const prevRev = input.settings.activeTargetProfile?.revision;
  return {
    ...applyTargetPins(base, pins), floorsBound,
    revision: typeof prevRev === "number" ? prevRev + 1 : 1,
    source: input.source ?? "derived", effectiveFrom: input.today, pins,
    inputs: {
      effectiveDate: input.today, weightKg, weightSource: input.latestWeighInKg == null ? "onboarding" : "weigh-in",
      trainingWeekdays, activity: input.settings.activityLevel, goal: input.settings.goal,
      goalRateBpWeek: input.settings.goalRateBpWeek ?? 0, formulaName,
    },
  };
}

export function deriveTargetRevision(input: DeriveTargetRevisionInput): TargetRevision & {
  floorsBound: EnergyFloorBound[]; floors: TargetRevisionFloors; seed: TargetSeed;
} {
  if (!isProfileComplete(input.settings)) throw new Error("Cannot derive targets from an incomplete profile");
  const settings = eligibleSettings(input);
  const weightKg = weightForTargets(settings, input.latestWeighInKg);
  if (weightKg === null) throw new Error("Cannot derive targets without a weight");
  const profile = { ...energyProfileFrom(settings), weightKg, ...(standardProtein(input.eligibility) ? { proteinStandard: true } : {}) };
  const trainingWeekdays = [...new Set(input.trainingWeekdays)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
  const date = effectiveDate(input.today);
  const derived = deriveTargets(profile, date, trainingWeekdays.length);
  const seed: TargetSeed = {
    initialTdeeKcal: derived.rate.tdeeKcal, bmrKcal: Math.round(Number(bmr(profile, date).toFixed(6))),
    bmrMethod: bmrMethod(profile, date), activityModelVersion: ACTIVITY_MODEL_VERSION, derivationVersion: TARGET_DERIVATION_VERSION,
  };
  const fromBase = deriveTargetRevisionFromBase(
    { ...input, settings: withProteinCap(settings, input.eligibility, derived), trainingWeekdays },
    derived, TARGET_FORMULA_NAME, derived.floorsBound,
  );
  // Preserve the user's own protein pin while enforcing the kidney cap on the computed macros.
  const revision = { ...fromBase, pins: { ...fromBase.pins, proteinG: settings.proteinG } };
  const proteinGMin = revision.training.protein;
  return {
    ...revision,
    floors: {
      kcalMin: macroMinimumKcal({ proteinGMin, fatGMin: PROFILE_FAT_G_MIN, carbGMin: PROFILE_CARB_G_MIN }),
      kcalMinSource: "macro_minimum", proteinGMin, fatGMin: PROFILE_FAT_G_MIN, carbGMin: PROFILE_CARB_G_MIN,
    },
    seed,
  };
}

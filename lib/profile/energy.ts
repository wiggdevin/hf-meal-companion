/** Pure BMR, TDEE, and macro-cycling target calculation (Mifflin-St Jeor or recent measured Katch-McArdle). */
import type { ActivityLevel, BodyFatSource, Goal, Macros, Settings } from "../types";
import { macroMinimumKcal, proteinBasisKg, rateTarget, validateRate, type RateTarget } from "./rate-goal";
import { STANDARD_PROTEIN_G_PER_KG } from "./rate-eligibility";

export type EnergyProfile = {
  sex: "female" | "male" | "unspecified";
  birthYear: number; heightCm: number; weightKg: number;
  bodyFatPct?: number | null; bodyFatSource?: BodyFatSource | null; bodyFatMeasuredOn?: string | null;
  activityLevel: ActivityLevel; goal: Goal; goalRateBpWeek: number; proteinStandard?: boolean;
};
type DayKind = "training" | "rest";
export type EnergyFloorBound = `${DayKind}:${"kcal" | "carbs" | "fat"}`;
export type RateOutcome = RateTarget & { tdeeKcal: number; kcalMin: number };
export type DerivedTargets = { training: Macros; rest: Macros; floorsBound: EnergyFloorBound[]; rate: RateOutcome };
type CompleteProfileSettings = Settings & {
  sex: "female" | "male" | "unspecified"; birthYear: number; heightCm: number;
  weightKg: number; activityLevel: ActivityLevel; goal: Goal;
};
const ACTIVITY_FACTORS: Record<ActivityLevel, number> = { sedentary: 1.2, light: 1.3, moderate: 1.4, active: 1.55, very_active: 1.7 };
const SEX_BMR_TERM: Record<EnergyProfile["sex"], number> = { male: 5, female: -161, unspecified: -78 };
const MEASURED_SOURCES: ReadonlySet<BodyFatSource> = new Set(["dexa", "inbody", "clinical_bia"]);
const [FAT_G_MIN, CARB_G_MIN] = [50, 100];
export const KATCH_MAX_AGE_DAYS = 180;
export const ACTIVITY_MODEL_VERSION = "activity-2026-09-22";
type BodyFatProvenance = Pick<EnergyProfile, "bodyFatPct" | "bodyFatSource" | "bodyFatMeasuredOn">;
export const activityFactor = (level: ActivityLevel): number => ACTIVITY_FACTORS[level];
export function isoDay(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const parsed = new Date(Date.UTC(y, m, d));
  return parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m && parsed.getUTCDate() === d ? value.slice(0, 10) : null;
}

export function katchEligible(profile: BodyFatProvenance, today: Date): boolean {
  if (typeof profile.bodyFatPct !== "number" || !profile.bodyFatSource || !MEASURED_SOURCES.has(profile.bodyFatSource)) return false;
  const measuredOn = isoDay(profile.bodyFatMeasuredOn);
  if (measuredOn === null) return false;
  const ageDays = (Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - Date.parse(`${measuredOn}T00:00:00Z`)) / 86_400_000;
  return ageDays >= 0 && ageDays <= KATCH_MAX_AGE_DAYS;
}

export function settingsWithBodyFatProvenance<T extends BodyFatProvenance>(before: T, after: T): T {
  const cleared = after.bodyFatPct == null;
  const same = (k: keyof BodyFatProvenance) => (after[k] ?? null) === (before[k] ?? null);
  return !cleared && (same("bodyFatPct") || !same("bodyFatSource") || !same("bodyFatMeasuredOn"))
    ? after : { ...after, bodyFatSource: null, bodyFatMeasuredOn: null };
}
export const bmrMethod = (profile: EnergyProfile, today: Date): "mifflin" | "katch" =>
  katchEligible(profile, today) && typeof profile.bodyFatPct === "number" ? "katch" : "mifflin";
export function bmr(profile: EnergyProfile, today: Date): number {
  if (bmrMethod(profile, today) === "katch" && typeof profile.bodyFatPct === "number") {
    return 370 + 21.6 * profile.weightKg * (1 - profile.bodyFatPct / 100);
  }
  const age = today.getUTCFullYear() - profile.birthYear;
  return 10 * profile.weightKg + 6.25 * profile.heightCm - 5 * age + SEX_BMR_TERM[profile.sex];
}
export const tdee = (profile: EnergyProfile, today: Date): number =>
  bmr(profile, today) * activityFactor(profile.activityLevel);
const atwater = (p: number, c: number, f: number) => 4 * p + 4 * c + 9 * f;
function cycledCarbs(baseCarbs: number, trainingDays: number): { training: number; rest: number } {
  const restDays = 7 - trainingDays;
  if (trainingDays === 0 || restDays === 0) return { training: baseCarbs, rest: baseCarbs };
  const exactT = baseCarbs * 1.1;
  const exactR = baseCarbs * (1 - (0.1 * trainingDays / restDays));
  const roundedT = Math.round(exactT);
  const rank = (c: { training: number; rest: number }) => {
    const err = Math.abs(trainingDays * c.training + restDays * c.rest - 7 * baseCarbs) * 4 / 7;
    return err <= 1 ? Math.abs(c.training - exactT) + Math.abs(c.rest - exactR) : 1_000 + err;
  };
  let best = { training: roundedT, rest: Math.round(exactR) };
  for (let delta = -3; delta <= 3; delta += 1) {
    const training = roundedT + delta;
    const candidate = { training, rest: Math.round((7 * baseCarbs - trainingDays * training) / restDays) };
    if (rank(candidate) < rank(best)) best = candidate;
  }
  return best;
}

export function deriveTargets(profile: EnergyProfile, today: Date, trainingDays: number): DerivedTargets {
  if (profile.goalRateBpWeek !== 0 && !validateRate(profile.goal, profile.goalRateBpWeek)) {
    throw new Error(`Goal rate ${profile.goalRateBpWeek} bp/week is not a preset for ${profile.goal}`);
  }
  const proteinFactor = profile.proteinStandard ? STANDARD_PROTEIN_G_PER_KG
    : profile.goal === "lose_fat" || profile.goal === "recomp" ? 2 : 1.8;
  const protein = Math.round(proteinBasisKg(profile.weightKg, profile.heightCm) * proteinFactor);
  const kcalMin = macroMinimumKcal({ proteinGMin: protein, fatGMin: FAT_G_MIN, carbGMin: CARB_G_MIN });
  const tdeeKcal = Math.round(Number(tdee(profile, today).toFixed(6)));
  const rate: RateOutcome = {
    ...rateTarget({ tdeeKcal, weightBasisKg: profile.weightKg, goalRateBpWeek: profile.goalRateBpWeek, kcalMin }),
    tdeeKcal, kcalMin,
  };
  const rawFat = Math.round(0.25 * rate.targetKcal / 9);
  const fat = Math.max(FAT_G_MIN, rawFat);
  const carbs = cycledCarbs(Math.round((rate.targetKcal - 4 * protein - 9 * fat) / 4), trainingDays);
  const floorsBound: EnergyFloorBound[] = [];
  const dayAtFloor = (kind: DayKind, rawCarbs: number, scheduled: boolean): Macros => {
    if (scheduled && rawFat < FAT_G_MIN) floorsBound.push(`${kind}:fat`);
    if (scheduled && rawCarbs < CARB_G_MIN) floorsBound.push(`${kind}:carbs`);
    if (scheduled && rate.bound === "kcal_min") floorsBound.push(`${kind}:kcal`);
    const c = Math.max(CARB_G_MIN, rawCarbs);
    return { protein, carbs: c, fat, kcal: atwater(protein, c, fat) };
  };
  const training = dayAtFloor("training", carbs.training, trainingDays > 0);
  const rest = dayAtFloor("rest", carbs.rest, 7 - trainingDays > 0);
  if (training.kcal !== atwater(training.protein, training.carbs, training.fat)
    || rest.kcal !== atwater(rest.protein, rest.carbs, rest.fat)
    || training.kcal < kcalMin || rest.kcal < kcalMin) {
    throw new Error("Derived target calorie identity failed");
  }
  return { training, rest, floorsBound, rate };
}
export const isProfileComplete = (s: Settings): s is CompleteProfileSettings =>
  (s.sex === "female" || s.sex === "male" || s.sex === "unspecified")
  && typeof s.birthYear === "number" && typeof s.heightCm === "number" && typeof s.weightKg === "number"
  && s.activityLevel != null && s.goal != null;
export function energyProfileFrom(settings: Settings): EnergyProfile {
  if (!isProfileComplete(settings)) throw new Error("Cannot build an energy profile from incomplete settings");
  return {
    sex: settings.sex, birthYear: settings.birthYear, heightCm: settings.heightCm, weightKg: settings.weightKg,
    bodyFatPct: settings.bodyFatPct ?? null, bodyFatSource: settings.bodyFatSource ?? null,
    bodyFatMeasuredOn: settings.bodyFatMeasuredOn ?? null,
    activityLevel: settings.activityLevel, goal: settings.goal, goalRateBpWeek: settings.goalRateBpWeek ?? 0,
  };
}
export const weightForTargets = (settings: Pick<Settings, "weightKg">, latestWeighInKg?: number | null): number | null =>
  latestWeighInKg ?? settings.weightKg ?? null;

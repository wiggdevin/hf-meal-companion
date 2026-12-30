/** Onboarding draft state, reducer, account disposition, and completion builders. */
import { accountKey, currentAccountOrNull } from "@/lib/device/account";
import { agentToStore } from "@/lib/agent-prefs";
import type { ConstraintsPut } from "@/lib/coach/types";
import { kgToLb, LB_PER_KG, type WeightUnit } from "@/lib/health/units";
import { applyDerivedProfile } from "@/lib/targets";
import { DEFAULT_RATE_BP, confirmedRate, validateRate } from "@/lib/profile/rate-goal";
import type { ActivityLevel, BodyFatSource, Goal, Settings } from "@/lib/types";
import type { Profile } from "@/lib/constraints-client";
import type { HeightUnit } from "@/lib/units/height";
import { AdultOnlyError, paceAllowed, type TargetEligibility } from "@/lib/profile/rate-eligibility";
import { ONBOARDING_CUTOVER } from "@/lib/profile/onboarding-cutover";
import { shiftForFirstMeal } from "@/lib/plan";
import { cookingEffortFromDietPrefs, dietPrefsTaste, type CookingEffort, type ProfileDietPrefs } from "@/lib/sync/user-settings";

export { ONBOARDING_CUTOVER };
export const PREFERENCE_FLAGS = [
  "vegetarian", "vegan", "pescatarian", "no_pork", "no_beef", "no_shellfish",
  "no_eggs", "no_soy", "no_peanuts", "low_fodmap", "halal", "kosher",
] as const;
export const ONBOARDING_INVITE_DISMISSED_NAME = "onboarding-invite-dismissed-at";
export const ONBOARDING_COUNTRY_CHIP = "US";
const ONBOARDING_INVITE_DISMISS_MS = 30 * 24 * 60 * 60 * 1000;
export const onboardingInviteDismissedKey = (): string | null => {
  const h = currentAccountOrNull();
  return h === null ? null : accountKey(h, ONBOARDING_INVITE_DISMISSED_NAME);
};
export type PreferenceFlag = (typeof PREFERENCE_FLAGS)[number];
export type BodyDraftKey = "heightCm" | "birthYear" | "bodyFatPct";
export type PlanField = "trainingKcal" | "restKcal" | "proteinG";
export type OnboardingDisposition = "force" | "invite" | "none";
export type ServerOnboardingRow = { first_opened_at?: unknown; onboarded_at?: unknown };
export type LocalOnboardingState = { firstOpenedAt?: unknown; onboardedAt?: unknown };
type OnboardingRowQuery = { maybeSingle: () => PromiseLike<{ data?: unknown; error?: unknown }> };
export type AccountOnboardingClient = {
  from: (table: string) => { select: (columns: string) => OnboardingRowQuery & { eq?: (c: string, v: string) => OnboardingRowQuery } };
};
export type OnboardingState = {
  step: number; body: Record<BodyDraftKey, string> & { sex: "female" | "male" | "unspecified" | "" };
  bodyFatSource: BodyFatSource | null; bodyFatMeasuredOn: string | null;
  heightUnit: HeightUnit; weight: string; weightUnit: WeightUnit;
  /** Exact kg behind a seeded/converted `weight` text so untouched values do not drift on round-trip. */
  weightSeed?: { text: string; unit: WeightUnit; kg: number };
  activityLevel: ActivityLevel | null; trainingWeekdays: number[]; goal: Goal | null;
  goalRateBpWeek: number | null; prefsText: string; flags: PreferenceFlag[];
  /** The rules the account already had: reading the text can add a rule, and only a tap removes one of these. */
  savedFlags?: PreferenceFlag[];
  /** The text the account already had, so a restored draft can tell whether it was edited. */
  savedText?: string;
  cookingEffort: CookingEffort | null; userOverrides: Partial<Record<PreferenceFlag, boolean>>;
  planEdits: Partial<Record<PlanField, number | null>>; mealsPerDay: number | null;
  firstMealTime?: string | null; countryCode?: string | null; birthDate?: string | null;
};
export type OnboardingAction =
  | { type: "replace"; state: OnboardingState } | { type: "step"; value: number }
  | { type: "edit_body"; key: BodyDraftKey; value: string }
  | { type: "set_sex"; value: "female" | "male" | "unspecified" | "" }
  | { type: "set_body_fat_source"; source: BodyFatSource | null; measuredOn: string | null }
  | { type: "set_height_unit"; value: HeightUnit } | { type: "edit_weight"; value: string }
  | { type: "set_weight_unit"; value: WeightUnit } | { type: "set_activity"; value: ActivityLevel }
  | { type: "toggle_weekday"; value: number } | { type: "set_goal"; value: Goal }
  | { type: "set_goal_rate"; value: number } | { type: "set_prefs_text"; value: string }
  | { type: "toggle_flag"; flag: PreferenceFlag } | { type: "merge_flags"; flags: PreferenceFlag[]; drop?: PreferenceFlag[] }
  | { type: "set_cooking_effort"; value: CookingEffort | null }
  | { type: "edit_plan"; field: PlanField; value: number } | { type: "set_meals_per_day"; value: number }
  | { type: "set_first_meal_time"; value: string | null } | { type: "set_country"; value: string | null }
  | { type: "set_birth_date"; value: string | null } | { type: "reset_plan" };
const text = (v: number | null | undefined) => (typeof v === "number" ? String(v) : "");
const toggle = <T>(values: T[], value: T) =>
  values.includes(value) ? values.filter((i) => i !== value) : [...values, value];
const finiteTimestamp = (v: unknown) => {
  if (typeof v !== "string") return null;
  const ts = Date.parse(v);
  return Number.isFinite(ts) ? ts : null;
};
const finiteInRange = (raw: string, min: number, max: number, integer = false): number | null => {
  const v = Number(raw.trim());
  return Number.isFinite(v) && v >= min && v <= max && (!integer || Number.isInteger(v)) ? v : null;
};
const appendUnique = (cur: string[], add: string[]) => [...cur, ...add.filter((i) => !cur.includes(i))];
export function normalizePreferenceFlags(flags: readonly string[] | undefined): PreferenceFlag[] {
  const normalized = new Set(flags?.map((f) => (f === "no_nuts" ? "no_peanuts" : f)));
  return PREFERENCE_FLAGS.filter((f) => normalized.has(f));
}

export function isExistingAccount(firstOpenedAt: string): boolean {
  const openedAt = finiteTimestamp(firstOpenedAt);
  return openedAt !== null && openedAt <= Date.parse(ONBOARDING_CUTOVER);
}
/** Disposition from the account's own `user_settings` row (never the device-wide blob). */
export function accountDisposition(serverRow: ServerOnboardingRow | null): OnboardingDisposition {
  if (serverRow === null) return "force";
  if (finiteTimestamp(serverRow.onboarded_at) !== null) return "none";
  // Only an explicit JSON null may force onboarding; unreadable values stay "invite".
  if (serverRow.onboarded_at !== null) return "invite";
  const openedAt = finiteTimestamp(serverRow.first_opened_at);
  if (openedAt === null) return "invite";
  return openedAt > Date.parse(ONBOARDING_CUTOVER) ? "force" : "invite";
}

export async function readAccountOnboardingRow(
  client: AccountOnboardingClient, expectedUserId?: string,
): Promise<ServerOnboardingRow | null | undefined> {
  try {
    const query = client.from("user_settings").select("first_opened_at, onboarded_at");
    const scoped = expectedUserId !== undefined && query.eq ? query.eq("user_id", expectedUserId) : query;
    const { data, error } = await scoped.maybeSingle();
    if (error || (data !== null && typeof data !== "object")) return undefined;
    if (data === null) return null;
    const row = data as Record<string, unknown>;
    return {
      ...(Object.hasOwn(row, "first_opened_at") ? { first_opened_at: row.first_opened_at } : {}),
      ...(Object.hasOwn(row, "onboarded_at") ? { onboarded_at: row.onboarded_at } : {}),
    };
  } catch {
    return undefined;
  }
}

export function shouldShowOnboardingInvite(disposition: OnboardingDisposition, dismissedAt: string | null, now: Date): boolean {
  if (disposition !== "invite") return false;
  if (!dismissedAt) return true;
  const dismissedMs = Date.parse(dismissedAt);
  return !Number.isFinite(dismissedMs) || now.getTime() - dismissedMs >= ONBOARDING_INVITE_DISMISS_MS;
}

export function readOnboardingInviteDismissedAt(
  storage: Pick<Storage, "getItem"> | null = typeof localStorage === "undefined" ? null : localStorage,
): string | null {
  const key = onboardingInviteDismissedKey();
  try { return key === null ? null : storage?.getItem(key) ?? null; } catch { return null; }
}

export function dismissOnboardingInvite(
  now: Date,
  storage: Pick<Storage, "setItem"> | null = typeof localStorage === "undefined" ? null : localStorage,
): string {
  const dismissedAt = now.toISOString();
  const key = onboardingInviteDismissedKey();
  try { if (key !== null) storage?.setItem(key, dismissedAt); } catch { /* ignore blocked storage */ }
  return dismissedAt;
}

export function createOnboardingState(settings: Settings, initial = 0): OnboardingState {
  const weightUnit = settings.weightUnit ?? "lb";
  const seededWeight = settings.weightKg == null ? ""
    : text(weightUnit === "lb" ? Math.round(kgToLb(settings.weightKg) * 10) / 10 : settings.weightKg);
  const savedFlags = normalizePreferenceFlags(settings.dietPrefs?.flags);
  return {
    step: Math.max(0, Math.min(5, initial)),
    body: {
      heightCm: text(settings.heightCm), birthYear: text(settings.birthYear), bodyFatPct: text(settings.bodyFatPct),
      sex: settings.sex === "female" || settings.sex === "male" || settings.sex === "unspecified" ? settings.sex : "",
    },
    bodyFatSource: settings.bodyFatSource ?? null, bodyFatMeasuredOn: settings.bodyFatMeasuredOn ?? null,
    heightUnit: settings.heightUnit ?? "ft_in", weight: seededWeight, weightUnit,
    ...(seededWeight && typeof settings.weightKg === "number" ? { weightSeed: { text: seededWeight, unit: weightUnit, kg: settings.weightKg } } : {}),
    activityLevel: settings.activityLevel ?? null,
    trainingWeekdays: settings.trainingWeekdays ? [...settings.trainingWeekdays] : [],
    goal: settings.goal ?? null, goalRateBpWeek: confirmedRate(settings.goal, settings.goalRateBpWeek),
    prefsText: settings.dietPrefs?.text ?? "", flags: savedFlags, ...(settings.dietPrefs?.text ? { savedText: settings.dietPrefs.text } : {}), ...(savedFlags.length > 0 ? { savedFlags } : {}),
    cookingEffort: cookingEffortFromDietPrefs(settings.dietPrefs), userOverrides: {}, planEdits: {},
    mealsPerDay: settings.mealsPerDay ?? null,
  };
}

export function parsedWeightKg(state: OnboardingState): number | null {
  const seed = state.weightSeed;
  if (seed && seed.text === state.weight && seed.unit === state.weightUnit
    && Number.isFinite(seed.kg) && seed.kg >= 20 && seed.kg <= 400) {
    return Math.round(seed.kg * 1000) / 1000;
  }
  const raw = Number(state.weight.trim());
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const kg = state.weightUnit === "lb" ? raw / LB_PER_KG : raw;
  return kg >= 20 && kg <= 400 ? Math.round(kg * 1000) / 1000 : null;
}

export function onboardingReducer(state: OnboardingState, action: OnboardingAction): OnboardingState {
  switch (action.type) {
    case "replace": return action.state;
    case "step": return { ...state, step: Math.max(0, Math.min(5, action.value)) };
    case "edit_body":
      return {
        ...state, body: { ...state.body, [action.key]: action.value },
        ...(action.key === "birthYear" && state.birthDate && state.birthDate.slice(0, 4) !== action.value.trim() ? { birthDate: null } : {}),
        ...(action.key === "bodyFatPct" && action.value.trim() !== state.body.bodyFatPct.trim() ? { bodyFatSource: null, bodyFatMeasuredOn: null } : {}),
      };
    case "set_body_fat_source": return { ...state, bodyFatSource: action.source, bodyFatMeasuredOn: action.measuredOn };
    case "set_sex": return { ...state, body: { ...state.body, sex: action.value } };
    case "set_height_unit": return { ...state, heightUnit: action.value };
    case "edit_weight": return { ...state, weight: action.value };
    case "set_weight_unit": {
      if (action.value === state.weightUnit) return state;
      const kg = parsedWeightKg(state);
      const weight = kg === null ? state.weight : action.value === "kg" ? String(kg) : String(Math.round(kg * LB_PER_KG * 10) / 10);
      return { ...state, weight, weightUnit: action.value, weightSeed: kg === null ? undefined : { text: weight, unit: action.value, kg } };
    }
    case "set_activity": return { ...state, activityLevel: action.value };
    case "toggle_weekday": return { ...state, trainingWeekdays: toggle(state.trainingWeekdays, action.value).sort((a, b) => a - b) };
    case "set_goal":
      return {
        ...state, goal: action.value,
        goalRateBpWeek: action.value === state.goal && state.goalRateBpWeek !== null ? state.goalRateBpWeek : DEFAULT_RATE_BP[action.value],
      };
    case "set_goal_rate": return state.goal !== null && validateRate(state.goal, action.value) ? { ...state, goalRateBpWeek: action.value } : state;
    case "set_prefs_text": return { ...state, prefsText: action.value };
    case "toggle_flag":
      return { ...state, flags: toggle(state.flags, action.flag), userOverrides: { ...state.userOverrides, [action.flag]: !state.flags.includes(action.flag) } };
    case "merge_flags":
      return { ...state, flags: PREFERENCE_FLAGS.filter((f) =>
        state.userOverrides[f] ?? (state.savedFlags?.includes(f) || action.flags.includes(f)
          || (action.drop !== undefined && state.flags.includes(f) && !action.drop.includes(f)))) };
    case "set_cooking_effort": return { ...state, cookingEffort: action.value };
    case "edit_plan": return { ...state, planEdits: { ...state.planEdits, [action.field]: action.value } };
    case "set_meals_per_day": return Number.isInteger(action.value) && action.value >= 2 && action.value <= 6 ? { ...state, mealsPerDay: action.value } : state;
    case "set_first_meal_time": return action.value === null || shiftForFirstMeal(action.value) !== null ? { ...state, firstMealTime: action.value } : state;
    case "set_country": return action.value === null || /^[A-Z]{2}$/.test(action.value) ? { ...state, countryCode: action.value } : state;
    case "set_birth_date": return action.value === null || /^\d{4}-\d{2}-\d{2}$/.test(action.value) ? { ...state, birthDate: action.value } : state;
    case "reset_plan": return { ...state, planEdits: { trainingKcal: null, restKcal: null, proteinG: null } };
  }
}

function candidateSettings(base: Settings, state: OnboardingState, onboardedAt: string): Settings {
  const bodyFat = state.body.bodyFatPct.trim() === "" ? null : finiteInRange(state.body.bodyFatPct, 3, 70);
  const existingPrefs = base.dietPrefs as ProfileDietPrefs | null | undefined;
  const dietPrefs: ProfileDietPrefs = {
    text: state.prefsText.trim(),
    flags: normalizePreferenceFlags(state.flags),
    ...(state.cookingEffort ? { lifestyle: { cookingEffort: state.cookingEffort } } : {}),
    ...(existingPrefs?.water ? { water: { ...existingPrefs.water } } : {}),
    ...dietPrefsTaste(existingPrefs), ...agentToStore(existingPrefs),
  };
  return {
    ...base, sex: state.body.sex || null,
    birthYear: finiteInRange(state.body.birthYear, 1900, new Date().getFullYear(), true),
    heightCm: finiteInRange(state.body.heightCm, 50, 260), heightUnit: state.heightUnit,
    bodyFatPct: bodyFat, bodyFatSource: bodyFat === null ? null : state.bodyFatSource,
    bodyFatMeasuredOn: bodyFat === null ? null : state.bodyFatMeasuredOn,
    weightKg: parsedWeightKg(state), weightUnit: state.weightUnit, activityLevel: state.activityLevel,
    goal: state.goal, goalRateBpWeek: confirmedRate(state.goal, state.goalRateBpWeek),
    trainingWeekdays: [...state.trainingWeekdays], mealsPerDay: state.mealsPerDay,
    ...(state.countryCode !== undefined ? { countryCode: state.countryCode } : {}),
    dietPrefs, onboardedAt,
  };
}

export function missingProfileFields(state: OnboardingState, eligibility?: TargetEligibility): string[] {
  const missing: string[] = [];
  if (!state.body.sex) missing.push("sex");
  if (finiteInRange(state.body.birthYear, 1900, new Date().getFullYear(), true) === null) missing.push("birth year");
  if (finiteInRange(state.body.heightCm, 50, 260) === null) missing.push("height");
  if (parsedWeightKg(state) === null) missing.push("weight");
  if (state.activityLevel === null) missing.push("activity level");
  if (state.goal === null) missing.push("goal");
  else if (paceAllowed(eligibility) && confirmedRate(state.goal, state.goalRateBpWeek) === null) missing.push("goal rate");
  return missing;
}

const PLAN_FIELDS = ["trainingKcal", "restKcal", "proteinG"] as const;
export function buildCompletedSettings(
  base: Settings, state: OnboardingState, now: Date, eligibility?: TargetEligibility, weighInKg?: number | null,
): Settings {
  if (missingProfileFields(state, eligibility).length > 0) throw new Error("Cannot use an incomplete onboarding profile");
  const candidate = candidateSettings(base, state, now.toISOString());
  const settings = paceAllowed(eligibility) ? candidate : { ...candidate, goalRateBpWeek: null };
  // A field edited or reset here is measured against the suggestion, not against the pin the account already had.
  for (const field of PLAN_FIELDS) if (state.planEdits[field] !== undefined) settings[field] = null;
  const derived = applyDerivedProfile(settings, now, weighInKg, settings.trainingWeekdays ?? [], eligibility);
  const targets = derived.activeTargetProfile!;
  const defaults: Record<PlanField, number> = {
    trainingKcal: targets.training.kcal, restKcal: targets.rest.kcal, proteinG: targets.training.protein,
  };
  const pins: Partial<Pick<Settings, PlanField>> = {};
  for (const field of PLAN_FIELDS) {
    const value = state.planEdits[field];
    if (value !== undefined) pins[field] = value === defaults[field] ? null : value;
  }
  const completed = { ...derived, ...pins };
  const pinned = Object.values(pins).some((v) => v != null)
    ? applyDerivedProfile(completed, now, weighInKg, completed.trainingWeekdays ?? [], eligibility) : derived;
  const shift = state.firstMealTime ? shiftForFirstMeal(state.firstMealTime, pinned) : null;
  return { ...completed, ...(shift !== null ? { shiftMinutes: shift } : {}) };
}

/** The settings a save would write, with the target they lead to: pins and the latest weigh-in included. */
export function previewCompletedSettings(
  base: Settings, state: OnboardingState, now: Date, eligibility?: TargetEligibility, weighInKg?: number | null,
): Settings | null {
  if (missingProfileFields(state, eligibility).length > 0) return null;
  try {
    const done = buildCompletedSettings(base, state, now, eligibility, weighInKg);
    return applyDerivedProfile(done, now, weighInKg, done.trainingWeekdays ?? [], eligibility);
  } catch (error) { if (error instanceof AdultOnlyError) return null; throw error; }
}
export const changedPlanFields = (base: Settings, completed: Settings): PlanField[] =>
  PLAN_FIELDS.filter((f) => base[f] !== completed[f]);
export const buildSkippedSettings = (base: Settings, now: Date): Settings => ({ ...base, onboardedAt: now.toISOString() });
type ConstraintPatch = Omit<ConstraintsPut, "baseRev">;
const FLAG_ALLERGENS: Partial<Record<PreferenceFlag, string[]>> = {
  no_shellfish: ["shellfish"], no_eggs: ["egg"], no_soy: ["soy"], no_peanuts: ["peanut"],
};
const FLAG_CATEGORIES: Partial<Record<PreferenceFlag, string[]>> = { low_fodmap: ["onion_garlic", "beans"] };
export const enforcedFlags = (): PreferenceFlag[] => [...PREFERENCE_FLAGS];
export const advisoryFlags = (): PreferenceFlag[] => [];
export function constraintPatchForFlags(
  flags: readonly PreferenceFlag[], profile: Profile, conditions: readonly string[] = [],
): ConstraintPatch | null {
  const avoidAllergens = appendUnique(profile.avoid_allergens, flags.flatMap((f) => FLAG_ALLERGENS[f] ?? []));
  const bannedCategories = appendUnique(profile.banned_categories, flags.flatMap((f) => FLAG_CATEGORIES[f] ?? []));
  const current = profile.conditions ?? [];
  const nextConditions = appendUnique(current, conditions.map((i) => i.trim().slice(0, 64)).filter(Boolean)).slice(0, 20);
  const patch: ConstraintPatch = {};
  if (avoidAllergens.length !== profile.avoid_allergens.length) patch.avoidAllergens = avoidAllergens;
  if (bannedCategories.length !== profile.banned_categories.length) patch.bannedCategories = bannedCategories;
  if (nextConditions.length !== current.length) patch.conditions = nextConditions;
  return Object.keys(patch).length > 0 ? patch : null;
}

export function projectedConstraintProfile(
  flags: readonly PreferenceFlag[], profile: Profile, conditions: readonly string[] = [],
): Profile {
  const patch = constraintPatchForFlags(flags, profile, conditions);
  return patch ? {
    ...profile,
    ...(patch.avoidAllergens ? { avoid_allergens: patch.avoidAllergens } : {}),
    ...(patch.bannedCategories ? { banned_categories: patch.bannedCategories } : {}),
    ...(patch.conditions ? { conditions: patch.conditions } : {}),
  } : profile;
}
export const weightLbFor = (state: OnboardingState): number | null => {
  const kg = parsedWeightKg(state);
  return kg === null ? null : kg * LB_PER_KG;
};

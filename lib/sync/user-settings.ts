import { BODY_FAT_SOURCES, type ActivityLevel, type BodyFatSource, type DietPrefs, type Goal, type Settings } from "../types";
import { isoDay } from "../profile/energy";
import { agentToStore, type StoredAgentPrefs } from "../agent-prefs";
import { waterPrefsFrom, type WaterPrefs } from "../water-prefs";
import { cuisinesFrom, parseCountryCode, parseCuisines, type CuisineKey } from "../profile/cuisines";
import { storedCompanionKeysOf, mascotKeyOf, type MascotKey } from "../profile/mascot";
import { tasteToStore, type TastePrefs } from "../profile/taste";

export const COOKING_EFFORTS = ["none", "minimal", "full"] as const;
export type CookingEffort = (typeof COOKING_EFFORTS)[number];
export type DietPrefsLifestyle = { cookingEffort: CookingEffort };
export type ProfileDietPrefs = DietPrefs & { lifestyle?: DietPrefsLifestyle; water?: WaterPrefs; taste?: TastePrefs } & StoredAgentPrefs;

export type UserSettingsProfileRow = {
  time_zone?: string | null; activity_prompt_dismissed_until?: string | null;
  height_cm?: number | null; height_unit?: "ft_in" | "cm" | null; weight_unit?: "lb" | "kg" | null;
  birth_year?: number | null; sex?: "female" | "male" | "unspecified" | null;
  body_fat_pct?: number | null; body_fat_source?: BodyFatSource | null; body_fat_measured_on?: string | null;
  weight_kg?: number | null; activity_level?: ActivityLevel | null; goal?: Goal | null;
  goal_rate_bp_week?: number | null; training_weekdays?: number[] | null; diet_prefs?: ProfileDietPrefs | null;
  onboarded_at?: string | null; meals_per_day?: number | null;
  cuisines?: CuisineKey[]; country_code?: string | null; mascot?: string | null; companions_hidden?: string[];
};

export type ProfileSettings = Omit<Pick<Settings,
  "heightCm" | "heightUnit" | "weightUnit" | "birthYear" | "sex" | "bodyFatPct" | "bodyFatSource"
  | "bodyFatMeasuredOn" | "weightKg" | "activityLevel" | "goal" | "goalRateBpWeek"
  | "trainingWeekdays" | "dietPrefs" | "onboardedAt" | "mealsPerDay">, "dietPrefs"> & {
  dietPrefs?: ProfileDietPrefs | null; cuisines?: CuisineKey[] | null; countryCode?: string | null;
  timeZone?: string | null; activityPromptDismissedUntil?: string | null; mascot?: MascotKey; companionsHidden?: string[];
};

const owns = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null;
export const parseCookingEffort = (v: unknown) => oneOf(COOKING_EFFORTS, v);

function dietPrefsFromRow(value: unknown): ProfileDietPrefs | null {
  if (value == null) return null;
  const row = typeof value === "object" ? (value as Record<string, unknown>) : {};
  const flags = Array.isArray(row.flags) ? row.flags.filter((f): f is string => typeof f === "string") : [];
  const effort = parseCookingEffort(typeof row.lifestyle === "object" && row.lifestyle !== null ? (row.lifestyle as Record<string, unknown>).cookingEffort : undefined);
  const [water, taste] = [waterPrefsFrom(row.water), tasteToStore(row.taste)];
  return {
    flags, ...(typeof row.text === "string" ? { text: row.text } : {}),
    ...(effort ? { lifestyle: { cookingEffort: effort } } : {}),
    ...(Object.keys(water).length > 0 ? { water } : {}), ...(taste ? { taste } : {}), ...agentToStore(row),
  };
}

export const cookingEffortFromDietPrefs = (v: unknown) => dietPrefsFromRow(v)?.lifestyle?.cookingEffort ?? null;
export const dietPrefsTaste = (dietPrefs: ProfileDietPrefs | null | undefined): { taste?: TastePrefs } => {
  const taste = tasteToStore(dietPrefs?.taste);
  return taste ? { taste } : {};
};
export const savedTasteKeys = (settings: Pick<Settings, "dietPrefs" | "cuisines">) => ({
  dislikes: [...(dietPrefsTaste(settings.dietPrefs).taste?.dislikes ?? [])], cuisines: [...(settings.cuisines ?? [])],
});
export const settingsWithCookingEffort = <T extends ProfileSettings>(settings: T, effort: CookingEffort): T & { dietPrefs: ProfileDietPrefs } => ({
  ...settings,
  dietPrefs: {
    flags: [...(settings.dietPrefs?.flags ?? [])],
    ...(settings.dietPrefs?.text !== undefined ? { text: settings.dietPrefs.text } : {}),
    lifestyle: { cookingEffort: effort },
    ...(settings.dietPrefs?.water ? { water: { ...settings.dietPrefs.water } } : {}),
    ...dietPrefsTaste(settings.dietPrefs), ...agentToStore(settings.dietPrefs),
  },
});

export function settingsProfileFromRow(row: UserSettingsProfileRow): ProfileSettings {
  return {
    ...(owns(row, "cuisines") ? { cuisines: cuisinesFrom(row.cuisines) } : {}),
    ...(owns(row, "country_code") ? { countryCode: parseCountryCode(row.country_code) } : {}),
    ...(owns(row, "time_zone") ? { timeZone: row.time_zone ?? null } : {}),
    ...(owns(row, "activity_prompt_dismissed_until") ? { activityPromptDismissedUntil: row.activity_prompt_dismissed_until ?? null } : {}),
    heightCm: row.height_cm ?? null, heightUnit: row.height_unit ?? "ft_in", weightUnit: row.weight_unit ?? "lb",
    birthYear: row.birth_year ?? null, sex: row.sex ?? null, bodyFatPct: row.body_fat_pct ?? null,
    bodyFatSource: oneOf(BODY_FAT_SOURCES, row.body_fat_source), bodyFatMeasuredOn: isoDay(row.body_fat_measured_on),
    weightKg: row.weight_kg ?? null, activityLevel: row.activity_level ?? null, goal: row.goal ?? null,
    goalRateBpWeek: typeof row.goal_rate_bp_week === "number" ? row.goal_rate_bp_week : null,
    trainingWeekdays: row.training_weekdays ? [...row.training_weekdays] : null,
    dietPrefs: dietPrefsFromRow(row.diet_prefs), onboardedAt: row.onboarded_at ?? null,
    mealsPerDay: typeof row.meals_per_day === "number" && Number.isInteger(row.meals_per_day) && row.meals_per_day >= 2 && row.meals_per_day <= 6 ? row.meals_per_day : null,
    mascot: mascotKeyOf(row.mascot),
    ...(owns(row, "companions_hidden") ? { companionsHidden: storedCompanionKeysOf(row.companions_hidden) } : {}),
  };
}

export function settingsProfileToRow(settings: ProfileSettings): UserSettingsProfileRow {
  const row: UserSettingsProfileRow = {
    ...(owns(settings, "timeZone") ? { time_zone: settings.timeZone ?? null } : {}),
    ...(owns(settings, "activityPromptDismissedUntil") ? { activity_prompt_dismissed_until: settings.activityPromptDismissedUntil ?? null } : {}),
    height_cm: settings.heightCm ?? null, height_unit: settings.heightUnit ?? "ft_in", weight_unit: settings.weightUnit ?? "lb",
    birth_year: settings.birthYear ?? null, sex: settings.sex ?? null, body_fat_pct: settings.bodyFatPct ?? null,
    body_fat_source: settings.bodyFatSource ?? null, body_fat_measured_on: isoDay(settings.bodyFatMeasuredOn),
    weight_kg: settings.weightKg ?? null, activity_level: settings.activityLevel ?? null, goal: settings.goal ?? null,
    goal_rate_bp_week: settings.goalRateBpWeek ?? null,
    training_weekdays: settings.trainingWeekdays ? [...settings.trainingWeekdays] : null,
    diet_prefs: settings.dietPrefs ? { ...(() => { const r = { ...settings.dietPrefs }; delete r.taste; return r; })(), flags: [...settings.dietPrefs.flags], ...dietPrefsTaste(settings.dietPrefs) } : null,
    onboarded_at: settings.onboardedAt ?? null, meals_per_day: settings.mealsPerDay ?? null,
    ...(settings.mascot !== undefined ? { mascot: mascotKeyOf(settings.mascot) } : {}),
  };
  if (settings.cuisines !== undefined) { const c = settings.cuisines === null ? [] : parseCuisines(settings.cuisines); if (c) row.cuisines = c; }
  if (settings.countryCode !== undefined) { const c = settings.countryCode === null ? null : parseCountryCode(settings.countryCode); if (settings.countryCode === null || c) row.country_code = c; }
  return row; // `companions_hidden` is written exclusively by lib/today/companion-visibility.ts
}

export function withBodyFatProvenance<T extends Record<string, unknown>>(before: Record<string, unknown>, after: T): T {
  if (!owns(after, "body_fat_pct")) return after;
  const same = (k: string) => !owns(after, k) || (after[k] ?? null) === (before[k] ?? null);
  const cleared = after.body_fat_pct === null || after.body_fat_pct === undefined;
  return !cleared && !(!same("body_fat_pct") && same("body_fat_source") && same("body_fat_measured_on"))
    ? after : { ...after, body_fat_source: null, body_fat_measured_on: null };
}

export function withSettingsProvenance<T extends { row: R; op: { payload?: unknown } }, R extends Record<string, unknown>>(current: Record<string, unknown>, out: T): T {
  const payload = out.op.payload as Record<string, unknown> | undefined;
  return { ...out, row: withBodyFatProvenance(current, out.row), op: payload ? { ...out.op, payload: withBodyFatProvenance(current, payload) } : out.op };
}

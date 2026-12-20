import type { Snapshot } from "./nutrients/snapshot";
import type { EnergyFloorBound } from "./profile/energy";
import type { CuisineKey } from "./profile/cuisines";
import type { MascotKey } from "./profile/mascot";
import type { Food } from "./foods";
export type DayType = "training-10" | "training-7-fasted" | "rest";
export type SlotId =
  | "coffee" | "pouches-pre" | "post-refuel" | "meal-1" | "meal-2"
  | "meal-3" | "meal-4" | "meal-5" | "meal-6" | "hot-chocolate";
export type Macros = { kcal: number; protein: number; carbs: number; fat: number };
export type TargetSet = { training: Macros; rest: Macros };
export type ActivityLevel = "sedentary" | "light" | "moderate" | "active" | "very_active";
export const BODY_FAT_SOURCES = [
  "dexa", "inbody", "clinical_bia", "consumer_scale", "visual_estimate", "typed_unknown",
] as const;
export type BodyFatSource = (typeof BODY_FAT_SOURCES)[number];
export type Goal = "lose_fat" | "recomp" | "maintain" | "gain_muscle";
export type TargetSource = "derived" | "proposal" | "manual";
export type TargetWeightSource = "weigh-in" | "onboarding" | "trend";
export const KCAL_MIN_SOURCES = ["macro_minimum", "legacy_default"] as const;
export type KcalMinSource = (typeof KCAL_MIN_SOURCES)[number];
export type TargetPins = { trainingKcal: number | null; restKcal: number | null; proteinG: number | null };
export type TargetInputs = {
  effectiveDate: string; weightKg: number; weightSource: TargetWeightSource;
  trainingWeekdays: number[]; activity: ActivityLevel; goal: Goal;
  goalRateBpWeek: number; formulaName: string;
};
export type TargetRevisionFloors = {
  kcalMin: number; kcalMinSource: KcalMinSource;
  proteinGMin: number; fatGMin: number; carbGMin: number;
};
export type TargetSeed = {
  initialTdeeKcal: number; bmrKcal: number; bmrMethod: "mifflin" | "katch";
  activityModelVersion: string; derivationVersion: string;
};
export type TargetRevision = TargetSet & {
  id?: string; revision: number; source: TargetSource; effectiveFrom: string;
  pins: TargetPins; inputs: TargetInputs; floors?: TargetRevisionFloors; seed?: TargetSeed | null;
};
export type ActiveTargetProfile = TargetSet
  & Partial<Omit<TargetRevision, keyof TargetSet>>
  & { floorsBound?: EnergyFloorBound[] };
export type DietPrefs = { flags: string[]; text?: string };
export type FoodComponent = {
  name: string; qty: number;
  unit: "oz" | "cup" | "tbsp" | "tsp" | "whole" | "pouch" | "can" | "g" | "ml";
  role: "protein" | "carb" | "fat" | "free";
  macros: Macros; foodKey?: string; foodKeyInvalid?: true;
};
export type MealTag = "no-cook" | "leftovers-friendly" | "low-fibre" | "eat-out-ok" | "floor-day";
export type Meal = {
  id: string; name: string; slot: SlotId; components: FoodComponent[];
  macros: Macros; prepMinutes: number; tags: MealTag[];
  reasons?: ("eaten_often" | "on_list")[];
};
export type Settings = {
  trainingKcal: number | null; restKcal: number | null; proteinG: number | null;
  proteinLocked: boolean; slotTimes: Partial<Record<SlotId, string>>;
  shiftMinutes: number; mealsPerDay?: number | null; ruleReviewReady?: boolean;
  changedAt: string | null; heightCm?: number | null;
  heightUnit?: "ft_in" | "cm"; weightUnit?: "lb" | "kg";
  birthYear?: number | null; sex?: "female" | "male" | "unspecified" | null;
  bodyFatPct?: number | null; bodyFatSource?: BodyFatSource | null;
  bodyFatMeasuredOn?: string | null; weightKg?: number | null;
  activityLevel?: ActivityLevel | null; goal?: Goal | null;
  goalRateBpWeek?: number | null; trainingWeekdays?: number[] | null;
  dietPrefs?: DietPrefs | null; cuisines?: CuisineKey[] | null;
  countryCode?: string | null; mascot?: MascotKey; companionsHidden?: string[];
  timeZone?: string | null; onboardedAt?: string | null;
  activeTargetProfile?: ActiveTargetProfile | null;
  targetHistory?: TargetRevision[] | null; targetHistorySince?: string | null;
  updatedAt?: string;
};
export type LoggedItem = {
  id: string; seq: number; food_ref_id: string; grams: number | null; qty: number; unit: string;
  snapshot: Partial<Snapshot>;
  foodId: string; name: string; portionLabel: string; macros: Macros;
};
export type LoggedFood = {
  id: string; foodId: string; name: string; slot?: SlotId | "snack";
  portionLabel: string; qty: number; grams: number; massUnknown?: true;
  macros: Macros; flags?: string[]; nutritionPartial?: boolean; note?: string;
  items?: LoggedItem[]; rev?: number; localOnly?: true; notSaved?: string; at: string;
};
export type SlotOverride = {
  baseMealId: string | null; components: FoodComponent[]; title?: string;
  followPlan?: boolean; time?: string; added?: boolean; removed?: boolean;
  cleared?: boolean; mutationId?: string;
  // Projection-only verdict fields stripped before syncing `plan_days`.
  ruleMark?: RuleMark | null; ruleMarkEpoch?: number; ruleMarkVerdictEpoch?: number;
  ruleMarkRulesKey?: string; ruleIngredients?: string[]; ruleAvoided?: string;
};
export type ConsumedRecipeSnapshot = {
  baseMealId: string; title: string; components: [FoodComponent];
};
export type EatenSlotState = {
  eaten_at: string | null; changed_at: string;
  consumed?: ConsumedRecipeSnapshot; history_epoch?: string;
};
export type StoredDay = {
  date: string; dayTypeOverride?: DayType; floorDay?: boolean; extras?: LoggedFood[];
  notes?: Partial<Record<SlotId, string>>; swaps?: Partial<Record<SlotId, string>>;
  itemOverrides?: Partial<Record<SlotId, SlotOverride>>;
  eaten?: Partial<Record<SlotId, string>>;
  consumedSlots?: Partial<Record<SlotId, ConsumedRecipeSnapshot>>;
  dayCompleteAt?: string; gut?: "good" | "iffy" | "flare";
  weightLb?: number; waterMl?: number; updatedAt?: string;
};
export type Store = {
  version: 1; firstOpenedAt: string; settings: Settings;
  days: Record<string, StoredDay>; foods: Record<string, Food>;
};
export type RuleMark = { verdict: "blocked" | "unknown"; reason: string };
export type ResolvedSlot = {
  slot: SlotId; time: string; label: string; meal: Meal | null;
  components: FoodComponent[]; macros: Macros; eaten: boolean; eatenAt?: string;
  note?: string; ruleMark?: RuleMark | null; componentRuleMarks?: (RuleMark | null)[];
};
export type ResolvedDay = {
  date: string; dayType: DayType; isFloorDay: boolean; targets: Macros | null;
  slots: ResolvedSlot[]; extras: LoggedFood[]; consumed: Macros; waterCups: number;
  gut?: "good" | "iffy" | "flare"; weightLb?: number;
};
export const ROTATION_EPOCH = "2026-01-01";
export const FLOORS = { carbsTraining: 100, carbsRest: 80, fat: 50 } as const;
export type Provenance =
  | { ai: true; source: "model" | "jev"; purpose?: string }
  | { ai: false; source: "app" };

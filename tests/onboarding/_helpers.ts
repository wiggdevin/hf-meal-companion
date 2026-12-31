import { expect, vi } from "vitest";
import type { Profile } from "@/lib/constraints-client";
import type { OnboardingPersistence } from "@/lib/profile/onboarding-client";
import {
  createOnboardingState, onboardingReducer, type OnboardingAction, type OnboardingState,
} from "@/lib/profile/onboarding-state";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";

export const EMPTY_PROFILE: Profile = {
  avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null,
};
export const FULL_PROFILE: Profile = { ...EMPTY_PROFILE, avoid_allergens: ["gluten", "dairy", "apple"] };
export const STARTER_CHOICES = [
  ...["p1", "p2", "p3", "p4", "p5", "p6"].map((id) => ({ id, role: "protein" as const })),
  { id: "c1", role: "carb" as const }, { id: "c2", role: "carb" as const },
  { id: "f1", role: "fat" as const }, { id: "f2", role: "fat" as const },
];
export const allEatsMarks = (): Record<string, string> =>
  Object.fromEntries(STARTER_CHOICES.map((c) => [c.id, "eats"]));
export const answeredProfile = (overrides: Partial<Settings> = {}): Settings => ({
  ...defaultSettings(), sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60,
  activityLevel: "moderate", goal: "recomp", ...overrides,
});
export const makeState = (extra: readonly OnboardingAction[] = [], base = defaultSettings()): OnboardingState =>
  ([
    { type: "edit_body", key: "heightCm", value: "165" }, { type: "edit_body", key: "birthYear", value: "1996" },
    { type: "set_sex", value: "female" }, { type: "edit_weight", value: "132.277" },
    { type: "set_activity", value: "moderate" }, { type: "set_goal", value: "recomp" }, ...extra,
  ] as readonly OnboardingAction[]).reduce(onboardingReducer, createOnboardingState(base));
export const completeState = (extra: readonly OnboardingAction[] = []): OnboardingState => makeState([
  { type: "edit_body", key: "bodyFatPct", value: "19.5" },
  { type: "set_prefs_text", value: "Vegetarian and no shellfish" },
  { type: "toggle_flag", flag: "vegetarian" }, { type: "toggle_flag", flag: "no_shellfish" }, ...extra,
]);
export const makePersistence = (overrides: Partial<OnboardingPersistence> = {}) => Object.assign({
  saveLocal: vi.fn<(settings: Settings) => void>(),
  saveSynced: vi.fn<OnboardingPersistence["saveSynced"]>(async () => undefined),
  saveWeighIn: vi.fn<OnboardingPersistence["saveWeighIn"]>(async () => null),
  loadConstraints: vi.fn<OnboardingPersistence["loadConstraints"]>(async () => null),
  saveConstraints: vi.fn<OnboardingPersistence["saveConstraints"]>(),
  localDate: () => "2026-09-19",
  hasWeighIn: () => false,
  openFoodWorld: vi.fn<OnboardingPersistence["openFoodWorld"]>(async () => {}),
  savedAsOff: vi.fn<NonNullable<OnboardingPersistence["savedAsOff"]>>(async () => true),
}, overrides);
export const jsonRes = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const expectContains = (text: string, parts: readonly string[]): void => {
  for (const part of parts) expect(text).toContain(part);
};

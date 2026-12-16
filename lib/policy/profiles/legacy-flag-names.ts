/**
 * The 12 legacy preference flags as a zero-dependency constant module.
 * Kept separate from legacy-flags.ts so client modules like lib/foods/starter.ts do not pull the
 * full dietary-profiles.draft.json catalog into the root layout bundle.
 */
export const LEGACY_PREFERENCE_FLAGS = [
  "vegetarian", "vegan", "pescatarian", "no_pork", "no_beef", "no_shellfish",
  "no_eggs", "no_soy", "no_peanuts", "low_fodmap", "halal", "kosher",
] as const;

export type LegacyPreferenceFlag = (typeof LEGACY_PREFERENCE_FLAGS)[number];

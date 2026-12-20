/** Zero-dependency list of the 12 legacy preference flags (keeps catalog JSON out of client bundles). */
export const LEGACY_PREFERENCE_FLAGS = [
  "vegetarian", "vegan", "pescatarian", "no_pork", "no_beef", "no_shellfish",
  "no_eggs", "no_soy", "no_peanuts", "low_fodmap", "halal", "kosher",
] as const;
export type LegacyPreferenceFlag = (typeof LEGACY_PREFERENCE_FLAGS)[number];

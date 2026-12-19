/** Tables whose writes bump admission-input clocks (enforced by tests/tenancy/admission-inputs.test.ts). */
export const ACCOUNT_ADMISSION_INPUTS = [
  "constraint_profiles", "user_food_prefs", "food_membership_revisions", "user_settings",
  "user_dietary_profiles", "food_world_condition_confirmations", "user_allergen_checks", "user_foods",
] as const;
export const SHARED_ADMISSION_INPUTS = [
  "food_allergen_evidence", "catalog_ingredients", "catalog_food_revisions", "catalog_food_nutrients",
  "catalog_foods", "catalog_portions", "food_refs", "food_facets",
] as const;
export const CLOCK_FUNCTIONS = { account: "rules_clock_bump", shared: "evidence_clock_bump" } as const;

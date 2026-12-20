/** Canonical facet IDs, per-facet rubric versions, and deterministic-only new/template facets. */
export const FACETS = [
  "human_food", "requires_preparation", "breakfast_fit", "lunch_fit", "dinner_fit", "snack_fit",
  "meat", "fish_seafood", "shellfish", "animal_product", "pork", "beef", "alcohol",
  "contains_gluten", "contains_dairy", "contains_egg", "contains_peanut", "contains_tree_nut",
  "contains_soy", "contains_sesame", "raw_cruciferous", "raw_leafy_greens", "onion_garlic",
  "beans", "simple_sugars",
] as const;
export type Facet = (typeof FACETS)[number];

export const RUBRIC_VERSION = 1;
export const STAGED_RUBRIC_VERSION = 2;
export const OCCASION_FACETS = ["breakfast_fit", "lunch_fit", "dinner_fit", "snack_fit"] as const;
export type OccasionFacet = (typeof OCCASION_FACETS)[number];
export const OCCASION_RUBRIC_VERSION = 2;

const OCCASION_FACET_SET: ReadonlySet<string> = new Set(OCCASION_FACETS);
export const isOccasionFacet = (facet: string): facet is OccasionFacet => OCCASION_FACET_SET.has(facet);
export const facetRubricVersion = (facet: Facet): number =>
  isOccasionFacet(facet) ? OCCASION_RUBRIC_VERSION : RUBRIC_VERSION;
export const rubricVersionsFor = (facets: readonly Facet[]): number[] =>
  [...new Set(facets.map(facetRubricVersion))].sort((a, b) => a - b);

export const NEW_FACETS = [
  "red_meat", "poultry", "processed_meat", "high_sodium", "added_sugar",
  "raw_or_undercooked_animal", "unpasteurized", "high_listeria_risk", "high_mercury_fish",
  "ultra_processed", "protein_dense", "tyramine_rich", "grapefruit_family", "star_fruit",
  "fava_bean", "aspartame", "phosphate_additive", "gelatin", "honey", "mollusc",
] as const;
export type NewFacet = (typeof NEW_FACETS)[number];

export const TEMPLATE_PREFIXES = ["contains_allergen:", "contains_ingredient:", "food_named:"] as const;
export const isTemplateFacet = (facetId: string): boolean =>
  TEMPLATE_PREFIXES.some((prefix) => facetId.startsWith(prefix) && facetId.length > prefix.length);

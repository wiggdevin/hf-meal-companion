import { RUBRIC_VERSION, type Facet } from "@/lib/foods/facet-vocabulary";
import type { Starter } from "@/lib/foods/starter";
import type { SuggestionFoodEvidence } from "@/lib/coach/suggest-evidence-types";
import { classifyWholeFood } from "@/lib/policy/whole-foods";

export type StarterEvidenceOptions = { denyOnly?: boolean };

/** Attach evidence proved by a bundled starter row; `denyOnly` emits only positive/denying facts. */
export function starterSuggestionEvidence(
  starter: Starter, current: SuggestionFoodEvidence, options: StarterEvidenceOptions = {},
): SuggestionFoodEvidence {
  const denyOnly = options.denyOnly === true;
  const hasAllergen = (key: string) => starter.allergens?.includes(key) === true || starter.mayContain?.includes(key) === true;
  const hasCategory = (key: string) => starter.categories?.includes(key) === true;
  const derived: Partial<Record<Facet, boolean>> = {
    human_food: true,
    animal_product: !starter.diets.includes("vegan"),
    meat: !starter.diets.includes("pescatarian"),
    fish_seafood: starter.diets.includes("pescatarian") && !starter.diets.includes("vegetarian"),
    shellfish: hasAllergen("shellfish"), pork: hasCategory("pork"), beef: hasCategory("beef"),
    contains_dairy: hasAllergen("dairy"), contains_egg: hasAllergen("egg"), contains_soy: hasAllergen("soy"),
    contains_peanut: hasAllergen("peanut"), contains_tree_nut: hasAllergen("tree-nut"),
    contains_gluten: hasAllergen("gluten") || hasAllergen("wheat"), beans: hasCategory("beans"),
  };
  const judgedAt = new Date().toISOString();
  const facets = { ...current.facets };
  for (const [facet, present] of Object.entries(derived) as [Facet, boolean][]) {
    const attested = { p: present ? 1 : 0, rubricVersion: RUBRIC_VERSION, judgedAt };
    if (present && facet !== "human_food") facets[facet] = attested;
    else if (!denyOnly || facet === "human_food") facets[facet] ??= attested;
  }
  const attestedFacets = Object.fromEntries((Object.entries(derived) as [Facet, boolean][])
    .filter(([facet, present]) => facet !== "human_food" && (present || !denyOnly))
    .map(([facet, present]) => [facet, present ? "present" : "absent"] as const));
  // The curated list names what a starter is, not everything it is not: only a plain whole food closes the other categories.
  const curated = starter.categories?.length && classifyWholeFood({ foodName: current.foodName }) ? [...starter.categories] : current.policyCategories;
  return {
    ...current, facets, attestedFacets,
    allergenTags: [...new Set([...(starter.allergens ?? []), ...(starter.mayContain ?? [])])],
    policyCategories: denyOnly ? curated : [...(starter.categories ?? [])],
  };
}

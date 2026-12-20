/** Ready policy-evidence port stub for plan-food tests (no DB). */
import { vi } from "vitest";
import type { PlanEvidencePort } from "@/lib/coach/plan-item-policy";
import type { SuggestionFoodEvidence } from "@/lib/coach/suggest-policy";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
const HUMAN_FOOD: SuggestionFoodEvidence["facets"] = { human_food: { p: 1, rubricVersion: 1, judgedAt: "2026-10-01T00:00:00.000Z" } };
export const readyPlanEvidence = (
  preferenceFlags: PolicyPreferenceFlag[] = [], byName: Record<string, Partial<SuggestionFoodEvidence>> = {},
) => vi.fn<PlanEvidencePort>(async (_userId, foods) => ({
  status: "ready", preferenceFlags,
  byIdentity: Object.fromEntries(foods.map((food) => {
    const name = (food as { name?: string }).name ?? "";
    return [`ref:${food.foodRefId}`, {
      allergenTags: [], allergenEvidence: {}, checkedAllergens: [], ingredientsText: null,
      foodName: name, foodBrand: null, policyCategories: [], facets: HUMAN_FOOD, noCook: null,
      onEatsList: false, onAvoidList: false, role: null, ...byName[name.toLowerCase()],
    } satisfies SuggestionFoodEvidence];
  })),
}));

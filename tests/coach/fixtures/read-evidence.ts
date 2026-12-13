import type { SuggestionEvidence } from "@/lib/coach/suggest-policy";

/** Evidence that was read and holds nothing against any food. For `loadSuggestionEvidence`. */
export const clearEvidence = async (): Promise<SuggestionEvidence> => ({
  status: "ready", preferenceFlags: [],
  byIdentity: new Proxy({}, { get: () => ({
    allergenTags: [], allergenEvidence: {}, checkedAllergens: [], ingredientsText: null, foodName: null,
    foodBrand: null, policyCategories: [], facets: { human_food: { p: 0.99 } }, noCook: null, onEatsList: false, onAvoidList: false,
    role: null,
  }) }),
}) as unknown as SuggestionEvidence;

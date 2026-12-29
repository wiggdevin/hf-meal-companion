import { sum, type ComposedItem, type ComposedMeal } from "@/lib/coach/compose";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { fitNote, fitsTarget } from "@/lib/coach/compose-size";
import type { SuggestionCandidate } from "@/lib/coach/suggest-candidates";
import { filterSuggestionCandidates, loadSuggestionEvidence, suggestionFoodIdentity, type SuggestionEvidence,
  type SuggestionEvidencePort } from "@/lib/coach/suggest-policy";
import { suggestionPolicyEvidence } from "@/lib/coach/suggest-verdict";
import { facetOutcome, FACET_RULES, type PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { evaluatePolicy, type ConstraintProfile } from "@/lib/policy/constraints";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";
import { facetPredicate } from "@/lib/policy/reason-words";

export type RecipeRefusal = {
  foodRefId: string; name: string; verdict: "blocked" | "unverified"; facet: string;
  preference: PolicyPreferenceFlag | "food_preferences" | "human_food" | "avoid_list"; message: string;
};
export type RecipePolicyResult = { items: ComposedItem[]; refusals: RecipeRefusal[] };
export type RecipePolicyOptions = {
  evidence?: SuggestionEvidence; evidencePort?: SuggestionEvidencePort; acceptAllowedGrounding?: boolean;
};
export type RecipeActionPolicyResult = { actions: CoachAction[]; refusals: string[] };
export type FilteredRecipeMeal = { meal: ComposedMeal | null; refusals: string[] };

export const rejectRecipeIngredients = (
  userId: string, items: readonly ComposedItem[], profile: ConstraintProfile, options?: RecipePolicyOptions,
): Promise<RecipePolicyResult> => filterRecipeIngredients(userId, items, profile, options);

export const recipeToolResult = (data: unknown, refusals: readonly string[]): unknown =>
  !refusals.length ? data : typeof data === "object" && data !== null ? { ...data, refusals: [...refusals] } : { data, refusals: [...refusals] };

const PREFERENCE_COPY: Record<PolicyPreferenceFlag, string> = {
  vegetarian: "vegetarian", vegan: "vegan", pescatarian: "pescatarian",
  no_pork: "no-pork", no_beef: "no-beef", no_shellfish: "no-shellfish",
  no_eggs: "egg-free", no_soy: "no-soy", no_peanuts: "peanut-free",
  low_fodmap: "low-FODMAP", halal: "halal", kosher: "kosher",
};
const FACET_COPY: Record<string, string> = {
  shellfish: "contains shellfish", contains_gluten: "contains gluten", contains_egg: "contains egg",
  contains_peanut: "contains peanuts", contains_tree_nut: "contains tree nuts",
  contains_soy: "contains soy", contains_sesame: "contains sesame",
  onion_garlic: "contains onion or garlic", beans: "contains beans",
  simple_sugars: "contains simple sugars", raw_cruciferous: "is raw cruciferous",
  raw_leafy_greens: "is a raw leafy green",
  high_fodmap_fruit: "contains a high-FODMAP fruit",
};
const loadEvidence = (userId: string, items: readonly ComposedItem[], profile: ConstraintProfile, options: RecipePolicyOptions) =>
  options.evidence ?? (options.evidencePort ?? loadSuggestionEvidence)(userId, items, { needsNoCook: false, facets: profileRuleFacets(profile.profileRules) });

export async function filterRecipeIngredients(
  userId: string, items: readonly ComposedItem[], profile: ConstraintProfile, options: RecipePolicyOptions = {},
): Promise<RecipePolicyResult> {
  const evidence = await loadEvidence(userId, items, profile, options);
  const kept: ComposedItem[] = [], refusals: RecipeRefusal[] = [];
  for (const [index, item] of items.entries()) {
    if (options.acceptAllowedGrounding && item.verdict === "allowed") { kept.push(item); continue; }
    const meal: ComposedMeal = { wish: "", slot: null, items: [item], totals: item.macros, target: item.macros, flagged: [], fitsTarget: true };
    const candidate: SuggestionCandidate = { meal, fit: 1, index };
    if (filterSuggestionCandidates([candidate], evidence, profile, false).candidates.length === 1) kept.push(item);
    else refusals.push(explainRefusal(item, evidence, profile));
  }
  return { items: kept, refusals };
}

export async function filterRecipeMeal(
  userId: string, meal: ComposedMeal, profile: ConstraintProfile, options?: RecipePolicyOptions,
): Promise<FilteredRecipeMeal> {
  const filtered = await rejectRecipeIngredients(userId, meal.items, profile, options);
  const refusals = filtered.refusals.map((r) => r.message);
  if (!filtered.items.length) return { meal: null, refusals };
  if (options?.acceptAllowedGrounding && filtered.items.length === meal.items.length) return { meal, refusals };
  const totals = sum(filtered.items), fits = fitsTarget(totals, meal.target);
  return {
    meal: {
      ...meal, items: filtered.items, totals, fitsTarget: fits, fitNote: fits ? null : fitNote(totals, meal.target),
      flagged: filtered.items.filter((i) => i.verdict === "blocked").map((i) => i.name),
      ...(refusals.length ? { refusals } : {}),
    },
    refusals,
  };
}

export async function filterRecipeActions(
  userId: string, actions: readonly CoachAction[], profile: ConstraintProfile, options: RecipePolicyOptions = {},
): Promise<RecipeActionPolicyResult> {
  const recipes = actions.filter((a) => a.kind === "save_recipe");
  if (!recipes.length) return { actions: [...actions], refusals: [] };
  const asComposed = (item: GroundedActionItem): ComposedItem => ({ ...item, macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 } });
  const keyOf = (foodRefId: string, name: string) => `${foodRefId}\u0000${name}`;
  const evidence = await loadEvidence(userId, recipes.flatMap((a) => a.items.map(asComposed)), profile, options);
  const keptActions: CoachAction[] = [], messages: string[] = [];
  for (const action of actions) {
    if (action.kind !== "save_recipe") { keptActions.push(action); continue; }
    const checked = await filterRecipeIngredients(userId, action.items.map(asComposed), profile, { evidence });
    const refusalByItem = new Map(checked.refusals.map((r) => [keyOf(r.foodRefId, r.name), r]));
    const checkedItems = action.items.map((item) => ({ ...item, verdict: refusalByItem.get(keyOf(item.foodRefId, item.name))?.verdict ?? item.verdict })) as GroundedActionItem[];
    const refusals = checked.refusals.map((r) => r.message);
    messages.push(...refusals);
    // Reject the whole recipe save if any ingredient fails; never silently store a different dish.
    if (checkedItems.some((item) => item.verdict !== "allowed")) {
      if (!refusals.length) messages.push(`I didn't save ${action.name ?? "that recipe"} — one of its ingredients can't be checked against your food rules yet.`);
      continue;
    }
    keptActions.push({ ...action, items: checkedItems, flagged: [] });
  }
  return { actions: keptActions, refusals: messages };
}

function explainRefusal(item: ComposedItem, evidence: SuggestionEvidence, profile: ConstraintProfile): RecipeRefusal {
  const facts = evidence.byIdentity[suggestionFoodIdentity(item)];
  const policy = evaluatePolicy(profile, suggestionPolicyEvidence(item.foodRefId, facts, evidence.preferenceFlags, profile));
  const human = facetOutcome("human_food", facts?.facets.human_food?.p, "exclude");
  const verdict = policy.verdict === "blocked" || human === "absent" || item.verdict === "blocked" ? "blocked" : "unverified";
  const mark = (policy.marks ?? []).find((m) => m.outcome === (verdict === "blocked" ? "present" : "unknown"));
  const facet = mark?.facet ?? (human !== "present" ? "human_food" : "food_preferences");
  const preference = evidence.preferenceFlags.find((flag) => FACET_RULES[flag].some((r) => r.facet === facet))
    ?? (facet === "high_fodmap_fruit" ? "low_fodmap" : facet === "avoid_list" ? "avoid_list" : facet === "human_food" ? "human_food" : "food_preferences");
  const finding = mark?.source === "floor" ? policy.allergens?.find((c) => c.allergen === mark.facet) : undefined;
  const text = finding ? `${finding.text.charAt(0).toLowerCase()}${finding.text.slice(1)}` : "";
  return {
    foodRefId: item.foodRefId, name: item.name, verdict, facet, preference,
    message: finding
      ? verdict === "blocked" ? `Skipped ${item.name}: ${text}.` : `Cannot verify ${item.name}: ${text} — marked Not verified.`
      : refusalMessage(item.name, verdict, facet, preference),
  };
}

function refusalMessage(name: string, verdict: RecipeRefusal["verdict"], facet: string, preference: RecipeRefusal["preference"]): string {
  if (verdict === "unverified") {
    const label = preference === "human_food" ? "as human food" : preference === "food_preferences" ? "for your food preferences"
      : preference === "avoid_list" ? "against your Avoid list" : `for your ${PREFERENCE_COPY[preference]} preference`;
    return `Cannot verify ${name} ${label} — marked Not verified.`;
  }
  if (preference === "avoid_list") return `Skipped ${name}: on your Avoid list.`;
  if (preference === "human_food") return `Skipped ${name}: not verified as human food.`;
  if (preference === "food_preferences") return `Skipped ${name}: blocked by your food preferences.`;
  return `Skipped ${name}: ${facetPredicate(facet) ?? FACET_COPY[facet] ?? facet.replaceAll("_", " ")} (your ${PREFERENCE_COPY[preference]} preference).`;
}

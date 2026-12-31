import type { CatalogRecipe, RecipeCandidate, RecipeEligibility, RecipeIngredient } from "@/lib/recipe-catalog/types";
import { evaluatePolicy, type ConstraintProfile, type PolicyEvidence } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { dbFood } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import { inAvoidFamily } from "@/lib/foods/world/avoid-names";
import { isCustomRule, matchesRule } from "@/lib/policy/custom-rules";
import { wholeFoodNameForWording } from "@/lib/recipes/whole-food-wording";
import { reasonFragment } from "@/lib/policy/reason-words";

export type RecipeEligibilityInput = {
  profile: ConstraintProfile; evidenceBySeq?: Readonly<Record<number, Partial<PolicyEvidence>>>;
  explicitAvoidFoodRefIds?: readonly string[]; explicitAvoidFoodDbIds?: readonly string[];
  explicitAvoidNames?: readonly string[]; preferenceFlags?: readonly PolicyPreferenceFlag[];
};
const BLOCKING = new Set(["not_published", "rights", "incomplete_recipe", "incomplete_ingredient", "avoid_list", "policy_block", "custom_cuisine"]);
const reason = (code: string, message: string, ingredientSeq?: number) => ({ code, message, ...(ingredientSeq === undefined ? {} : { ingredientSeq }) });

export const wholeFoodNameFor = (ing: RecipeIngredient, catalogDesc: string | null | undefined) => {
  const bundled = ing.foodDbId ? dbFood(ing.foodDbId) : undefined;
  return wholeFoodNameForWording(ing.name, catalogDesc || (bundled && !bundled.sr.startsWith("label:") ? bundled.sr : null));
};
export const hasCanonicalIngredientIdentity = (ing: RecipeIngredient) =>
  Boolean((ing.foodRefId && ing.catalogFoodRevisionId !== null) || (ing.foodDbId && dbFood(ing.foodDbId)));

export function recipeEligibility(recipe: CatalogRecipe, input: RecipeEligibilityInput): RecipeEligibility {
  const reasons: RecipeEligibility["reasons"] = [];
  const { profile } = input;
  if (recipe.publicationState !== "published") reasons.push(reason("not_published", "This recipe revision is not available for new plans."));
  if (recipe.source.rightsKind === "link_only" || !recipe.source.rightsRecord.trim()) reasons.push(reason("rights", "Complete recipe content is not permitted here."));
  if (!(recipe.servings > 0) || !recipe.name.trim() || !recipe.steps.length || recipe.steps.some((s) => !s.text.trim()) || !recipe.ingredients.length) {
    reasons.push(reason("incomplete_recipe", "Ingredients, servings, or ordered steps are missing."));
  }
  for (const rule of profile.custom_rules ?? []) {
    if (!isCustomRule(rule)) reasons.push(reason("invalid_rule", "A saved food rule could not be checked."));
    else if (rule.kind === "cuisine" && !recipe.cuisine?.trim()) reasons.push(reason("cuisine_evidence", "This recipe has no cuisine label to check against your exclusion."));
    else if (rule.kind === "cuisine" && matchesRule(recipe.cuisine ?? "", rule)) reasons.push(reason("custom_cuisine", `${recipe.cuisine} cuisine is excluded by your rule.`));
  }
  const avoidRefs = new Set([...(profile.avoid_food_ref_ids ?? []), ...(input.explicitAvoidFoodRefIds ?? [])]);
  const avoidDbIds = new Set(input.explicitAvoidFoodDbIds ?? []);
  const avoidNames = new Set((input.explicitAvoidNames ?? []).map(baseFoodName).filter(Boolean));
  const active = Boolean(profile.avoid_allergens.length || profile.banned_categories.length || profile.custom_rules?.length
    || profile.conditions?.length || profile.profileRules?.items?.length || input.preferenceFlags?.length);
  for (const ing of recipe.ingredients) {
    if (!(ing.quantity > 0) || !ing.unit.trim() || ing.grams === null || !(ing.grams > 0)) reasons.push(reason("incomplete_ingredient", `Check the quantity for ${ing.name}.`, ing.seq));
    if (!hasCanonicalIngredientIdentity(ing)) { reasons.push(reason("unknown_identity", `Identify ${ing.name} before recommending this recipe.`, ing.seq)); continue; }
    const supplied = input.evidenceBySeq?.[ing.seq] ?? {};
    const names = [ing.name, supplied.foodName, ing.foodDbId ? dbFood(ing.foodDbId)?.name : null].filter((n): n is string => Boolean(n));
    if ((ing.foodRefId !== null && avoidRefs.has(ing.foodRefId)) || (ing.foodDbId != null && avoidDbIds.has(ing.foodDbId)) || inAvoidFamily(names, avoidNames)) {
      reasons.push(reason("avoid_list", `${ing.name} is on your Avoid list.`, ing.seq)); continue;
    }
    if (profile.banned_categories.length && supplied.category == null) reasons.push(reason("category_evidence", `Cannot check your category rules for ${ing.name}.`, ing.seq));
    if (input.preferenceFlags?.length && supplied.facets === undefined) reasons.push(reason("facet_evidence", `Cannot check your food preferences for ${ing.name}.`, ing.seq));
    const entries = Object.entries(ing.allergenEvidence);
    const present = entries.filter(([, s]) => s === "present").map(([k]) => k);
    const mergedEvidence = {
      ...Object.fromEntries(entries.map(([k, s]) => [k, { level: s === "present" ? "listed" : "no_evidence", labelComplete: false } as const])),
      ...supplied.allergenEvidence,
      ...Object.fromEntries(present.map((k) => [k, { level: "listed" as const, labelComplete: false }])),
    };
    const verdict = evaluatePolicy(profile, {
      ...supplied, wholeFoodName: wholeFoodNameFor(ing, supplied.foodName), foodRefId: ing.foodRefId,
      allergenTags: [...new Set([...(supplied.allergenTags ?? []), ...present])], allergenEvidence: mergedEvidence,
      category: supplied.category ?? null, foodName: [ing.name, supplied.foodName].filter(Boolean).join(" "),
      onEatsList: false, onAvoidList: false, preferenceFlags: input.preferenceFlags, profileRules: profile.profileRules,
    });
    if (verdict.verdict === "blocked") reasons.push(reason("policy_block", `${ing.name} ${reasonFragment(verdict.reason)}`, ing.seq));
    else if (verdict.verdict === "unverified" && active) {
      if (verdict.marks?.some((m) => m.source === "profile" && m.facet.startsWith("custom_ingredient:") && m.outcome === "unknown")) {
        reasons.push(reason("ingredient_evidence", `Cannot check every ingredient in ${ing.name} against your custom rule.`, ing.seq));
      } else {
        const relevant = verdict.allergens?.filter((f) => f.outcome === "unknown").map((f) => f.allergen).join(", ");
        reasons.push(reason("policy_unknown", `Cannot check ${relevant || "your restrictions"} for ${ing.name}.`, ing.seq));
      }
    }
  }
  return { status: reasons.some((r) => BLOCKING.has(r.code)) ? "blocked" : reasons.length ? "unknown" : "eligible", reasons };
}
export const withRecipeEligibility = (recipe: CatalogRecipe, input: RecipeEligibilityInput): RecipeCandidate =>
  ({ ...recipe, eligibility: recipeEligibility(recipe, input) });

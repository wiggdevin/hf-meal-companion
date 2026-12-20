import type { CatalogRecipe, RecipeCandidate, RecipeSearch } from "@/lib/recipe-catalog/types";
import { withRecipeEligibility, type RecipeEligibilityInput } from "@/lib/recipes/eligibility";
import { dishSearchTerms, namesTerm, searchWords } from "@/lib/recipe-catalog/query";
import { normalizeCuisineFamily } from "@/lib/recipe-catalog/cuisine";
import { occasionFit } from "@/lib/recipes/occasion";
import { recipeTasteTerm, type RecipeTaste } from "@/lib/recipes/taste-join";

export type CandidatePreferences = {
  favoriteRecipeIds?: readonly string[]; favoriteFoodRefIds?: readonly string[];
  usualFoodRefIds?: readonly string[]; recentRecipeIds?: readonly string[];
  targetKcal?: number | null; taste?: RecipeTaste;
};
export type CandidateResult = {
  candidates: RecipeCandidate[];
  excluded: { revisionId: string; eligibility: RecipeCandidate["eligibility"] }[];
  noResultReasons: string[]; exactMatch: boolean;
};

const WORD_WEIGHT = 1000;
const indexedWords = (r: CatalogRecipe) =>
  searchWords([r.name, r.cuisine ?? "", ...r.dishTags, ...r.ingredients.map((i) => i.name)].join(" "));
const proteinPerServing = (r: CatalogRecipe) => {
  const p = r.nutritionPerServing.protein;
  return p && p.status !== "unknown" && p.value !== null ? p.value : Number.NaN;
};

/** Search ranks by query words and never drops a recipe unless an explicit filter/eligibility fails. */
export function findRecipeCandidates(
  recipes: readonly CatalogRecipe[], search: RecipeSearch,
  eligibility: RecipeEligibilityInput | ((recipe: CatalogRecipe) => RecipeEligibilityInput),
  preferences: CandidatePreferences = {},
): CandidateResult {
  const query = [...new Set(dishSearchTerms(search.query))];
  let exactMatch = query.length === 0;
  const favRecipes = new Set(preferences.favoriteRecipeIds ?? []);
  const favFoods = new Set(preferences.favoriteFoodRefIds ?? []);
  const usual = new Set(preferences.usualFoodRefIds ?? []);
  const recent = new Set(preferences.recentRecipeIds ?? []);
  const excludedRefs = new Set(search.excludedFoodRefIds ?? []);
  const cuisineTerms = search.cuisine ? searchWords(normalizeCuisineFamily(search.cuisine)) : null;
  const excluded: CandidateResult["excluded"] = [];
  const ranked: { candidate: RecipeCandidate; score: number }[] = [];
  for (const recipe of recipes) {
    if (cuisineTerms && !cuisineTerms.every((w) => searchWords(normalizeCuisineFamily(recipe.cuisine ?? "")).includes(w))) continue;
    if (search.maxMinutes !== undefined && (recipe.totalMinutes === null || recipe.totalMinutes > search.maxMinutes)) continue;
    if (search.effort === "none" && recipe.effort !== "none") continue;
    if (search.effort === "minimal" && recipe.effort === "standard") continue;
    if (search.minProtein !== undefined && !(proteinPerServing(recipe) >= search.minProtein)) continue;
    if (recipe.ingredients.some((i) => i.foodRefId && excludedRefs.has(i.foodRefId))) continue;
    const candidate = withRecipeEligibility(recipe, typeof eligibility === "function" ? eligibility(recipe) : eligibility);
    if (candidate.eligibility.status !== "eligible") {
      excluded.push({ revisionId: recipe.revisionId, eligibility: candidate.eligibility });
      continue;
    }
    const searchable = indexedWords(recipe);
    const matched = query.filter((w) => searchable.some((t) => namesTerm(t, w))).length;
    if (query.length && matched === query.length) exactMatch = true;
    const nameWords = searchWords(recipe.name);
    const exactName = query.length > 0 && query.every((w) => nameWords.includes(w));
    const kcal = recipe.nutritionPerServing.kcal;
    const macroFit = preferences.targetKcal && kcal?.status !== "unknown" && kcal?.value != null
      ? Math.max(0, 1 - Math.abs(kcal.value - preferences.targetKcal) / preferences.targetKcal) : 0;
    const occasion = search.occasion ? occasionFit(recipe, search.occasion) * 200 : 0;
    const joined = preferences.taste ? recipeTasteTerm(recipe.ingredients, preferences.taste, search.occasion ?? null) : null;
    const loose = (joined ? joined.unresolved : recipe.ingredients).map((i) => i.foodRefId);
    const tasteTerm = (joined?.points ?? 0) + loose.filter((r) => r && favFoods.has(r)).length
      + loose.filter((r) => r && usual.has(r)).length * 0.25;
    ranked.push({
      candidate,
      score: matched * WORD_WEIGHT + occasion + (exactName ? 100 : 0) + macroFit * 10
        + (favRecipes.has(recipe.recipeId) ? 3 : 0) + tasteTerm - (recent.has(recipe.recipeId) ? 2 : 0),
    });
  }
  ranked.sort((a, b) => b.score - a.score || a.candidate.name.localeCompare(b.candidate.name)
    || a.candidate.revisionId.localeCompare(b.candidate.revisionId));
  const limit = Math.max(0, Math.min(64, search.limit ?? 3));
  return {
    candidates: ranked.slice(0, limit).map((r) => r.candidate), excluded, exactMatch,
    noResultReasons: ranked.length ? [] : excluded.length
      ? summarizeExclusions(excluded)
      : ["No complete recipe matches the requested dish, cuisine, time, and effort."],
  };
}

export function summarizeExclusions(excluded: CandidateResult["excluded"]): string[] {
  const codes = new Set(excluded.flatMap((r) => r.eligibility.reasons.map((x) => x.code)));
  const summary: string[] = [];
  if (["avoid_list", "policy_block", "custom_cuisine"].some((c) => codes.has(c))) {
    summary.push("Some recipes conflict with your Avoid list or food rules.");
  }
  if (["category_evidence", "facet_evidence", "policy_unknown", "unknown_identity"].some((c) => codes.has(c))) {
    summary.push("Some ingredients need preference or restriction evidence before they can be recommended.");
  }
  return summary.length ? summary : ["No complete recipe is available for these filters."];
}

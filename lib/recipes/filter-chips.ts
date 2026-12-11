/**
 * Phase 20 1b R4 (spec D8): the quick filter chips on Foods › Recipes. Pure.
 * "Batch-friendly" is not here: no recipe field says it.
 */
import { dishSearchTerms, namesTerm, searchWords } from "@/lib/recipe-catalog/query";
import type { RecipeCandidate, RecipeSearch } from "@/lib/recipe-catalog/types";

export type RecipeChips = { quick: boolean; noCook: boolean; protein: boolean; cheap: boolean };
export const NO_CHIPS: RecipeChips = { quick: false, noCook: false, protein: false, cheap: false };
export const CHIP_LABELS: Record<keyof RecipeChips, string> = {
  quick: "≤ 15 min", noCook: "No cook", protein: "≥ 35 g protein", cheap: "Under $4 / serving",
};
/** Family matches: "Italian" also finds "Italian-inspired" (lib/recipe-catalog/cuisine.ts). */
export const CUISINE_CHIPS = ["American", "Mediterranean", "Italian", "Chinese", "Latin American"] as const;

const QUICK_MINUTES = 15;
const PROTEIN_GRAMS = 35;
const CHEAP_USD = 4;
/** The price chip filters on the phone, so it reads the whole bounded pool first. */
const CHEAP_POOL = 64;

export function anyChip(chips: RecipeChips): boolean {
  return chips.quick || chips.noCook || chips.protein || chips.cheap;
}

/** The search with the chips folded in; a chip only ever narrows the typed filters. */
export function withChips(search: RecipeSearch, chips: RecipeChips): RecipeSearch {
  return {
    ...search,
    ...(chips.quick ? { maxMinutes: Math.min(search.maxMinutes ?? QUICK_MINUTES, QUICK_MINUTES) } : {}),
    ...(chips.noCook ? { effort: "none" as const } : {}),
    ...(chips.protein ? { minProtein: PROTEIN_GRAMS } : {}),
    ...(chips.cheap ? { limit: CHEAP_POOL } : {}),
  };
}

/** A fully priced USD serving: the only cost the price chip can compare. */
const pricedUsd = (recipe: Pick<RecipeCandidate, "cost">): boolean => {
  const cost = recipe.cost;
  return cost?.status === "priced" && cost.currency === "USD" && cost.perServing !== null;
};

/** A fully priced USD recipe under $4 a serving. Partial or unknown costs never pass. */
export function cheapEnough(recipe: Pick<RecipeCandidate, "cost">): boolean {
  return pricedUsd(recipe) && (recipe.cost?.perServing ?? CHEAP_USD) < CHEAP_USD;
}

/** The price chip shows only when a result has a fully priced USD serving (the price book is on and worked). */
export function priceChipShown(recipes: readonly Pick<RecipeCandidate, "cost">[]): boolean {
  return recipes.some(pricedUsd);
}

/** The cards to show: the price chip filters the pool here, then the usual count. */
export function chipResults<T extends Pick<RecipeCandidate, "cost">>(recipes: readonly T[],
  chips: RecipeChips, count: number): T[] {
  return chips.cheap ? recipes.filter(cheapEnough).slice(0, count) : [...recipes];
}

/**
 * Whether some recipe carries every dish word of the query: the server's own test
 * (`findRecipeCandidates`, lib/recipes/candidates.ts), re-asked of the recipes the price chip kept.
 */
export function carriesQuery(recipes: readonly Pick<RecipeCandidate, "name" | "cuisine" | "dishTags" | "ingredients">[],
  query: string): boolean {
  const wanted = [...new Set(dishSearchTerms(query))];
  return wanted.length === 0 || recipes.some((recipe) => {
    const terms = searchWords([recipe.name, recipe.cuisine ?? "", ...recipe.dishTags,
      ...recipe.ingredients.map((ingredient) => ingredient.name)].join(" "));
    return wanted.every((word) => terms.some((term) => namesTerm(term, word)));
  });
}

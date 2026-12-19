import { dishSearchTerms, namesTerm, searchWords } from "@/lib/recipe-catalog/query";
import type { RecipeCandidate, RecipeSearch } from "@/lib/recipe-catalog/types";

export type RecipeChips = { quick: boolean; noCook: boolean; protein: boolean; cheap: boolean };
export const NO_CHIPS: RecipeChips = { quick: false, noCook: false, protein: false, cheap: false };
export const CHIP_LABELS: Record<keyof RecipeChips, string> = {
  quick: "≤ 15 min", noCook: "No cook", protein: "≥ 35 g protein", cheap: "Under $4 / serving",
};
export const CUISINE_CHIPS = ["American", "Mediterranean", "Italian", "Chinese", "Latin American"] as const;

const pricedUsd = (r: Pick<RecipeCandidate, "cost">) =>
  r.cost?.status === "priced" && r.cost.currency === "USD" && r.cost.perServing !== null;

export const anyChip = (c: RecipeChips) => c.quick || c.noCook || c.protein || c.cheap;
export const withChips = (search: RecipeSearch, c: RecipeChips): RecipeSearch => ({
  ...search,
  ...(c.quick ? { maxMinutes: Math.min(search.maxMinutes ?? 15, 15) } : {}),
  ...(c.noCook ? { effort: "none" as const } : {}),
  ...(c.protein ? { minProtein: 35 } : {}),
  ...(c.cheap ? { limit: 64 } : {}),
});
export const cheapEnough = (r: Pick<RecipeCandidate, "cost">) => pricedUsd(r) && (r.cost?.perServing ?? 4) < 4;
export const priceChipShown = (recipes: readonly Pick<RecipeCandidate, "cost">[]) => recipes.some(pricedUsd);
export const chipResults = <T extends Pick<RecipeCandidate, "cost">>(recipes: readonly T[], c: RecipeChips, count: number): T[] =>
  c.cheap ? recipes.filter(cheapEnough).slice(0, count) : [...recipes];

export function carriesQuery(
  recipes: readonly Pick<RecipeCandidate, "name" | "cuisine" | "dishTags" | "ingredients">[], query: string,
): boolean {
  const wanted = [...new Set(dishSearchTerms(query))];
  return !wanted.length || recipes.some((r) => {
    const terms = searchWords([r.name, r.cuisine ?? "", ...r.dishTags, ...r.ingredients.map((i) => i.name)].join(" "));
    return wanted.every((w) => terms.some((t) => namesTerm(t, w)));
  });
}

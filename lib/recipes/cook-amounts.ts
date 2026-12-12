/**
 * The amounts Cook mode lists (Phase 20 2a R5, D10). Pure.
 *
 * - From an accepted meal: that selection's own `ingredientSnapshot`, chosen by its selection id.
 * - From a recipe view: the snapshot only when exactly one accepted selection of that revision is on
 *   the viewed date; none, two or more, or a failed read give one serving (`servingLines`, the same
 *   formula `adaptRecipeServing` uses).
 */
import { servingLines, type CookLine } from "@/lib/recipes/adapt";
import type { AppliedSwap } from "@/lib/recipes/swap-contract";
import type { CatalogRecipe } from "@/lib/recipe-catalog/types";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";

export type CookAmounts = Readonly<{ lines: CookLine[]; basis: "selection" | "one_serving" }>;

type Selection = Pick<AcceptedRecipeSelection, "id" | "localDate" | "recipeRevisionId" | "ingredientSnapshot">;

function fromSnapshot(selection: Selection): CookLine[] {
  return [...selection.ingredientSnapshot].sort((a, b) => a.seq - b.seq)
    .map(({ seq, name, quantity, unit, grams }) => ({ seq, name, quantity, unit, grams }));
}

/** An accepted meal's own amounts, by selection id; null when that selection is not in the list. */
export function selectionAmounts(selections: readonly Selection[], selectionId: string): CookAmounts | null {
  const selection = selections.find((row) => row.id === selectionId);
  return selection ? { lines: fromSnapshot(selection), basis: "selection" } : null;
}

/** A recipe view's amounts on `date`; `selections` null when they could not be read. */
export function recipeViewAmounts(recipe: Pick<CatalogRecipe, "revisionId" | "ingredients" | "servings">,
  selections: readonly Selection[] | null, date: string): CookAmounts {
  const matches = (selections ?? []).filter((row) =>
    row.localDate === date && row.recipeRevisionId === recipe.revisionId);
  return matches.length === 1 ? { lines: fromSnapshot(matches[0]), basis: "selection" }
    : { lines: servingLines(recipe, 1), basis: "one_serving" };
}

/**
 * A swapped line keeps its grams and names the food that replaces it, shown in grams: the swap is
 * the same weight (its macros are per gram), so "1 tbsp" of the old food never becomes "1 tbsp" of
 * the new one. A line with no grams takes no swap (the view offers none).
 */
export function withSwaps(lines: readonly CookLine[], swaps: readonly AppliedSwap[]): (CookLine & { swappedFrom?: string })[] {
  return lines.map((line) => {
    const swap = swaps.find((row) => row.seq === line.seq);
    if (!swap || line.grams === null) return line;
    return { ...line, name: swap.name, swappedFrom: line.name, quantity: line.grams, unit: "g" };
  });
}

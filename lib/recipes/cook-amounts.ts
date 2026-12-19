import { servingLines, type CookLine } from "@/lib/recipes/adapt";
import type { AppliedSwap } from "@/lib/recipes/swap-contract";
import type { CatalogRecipe } from "@/lib/recipe-catalog/types";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";

export type CookAmounts = Readonly<{ lines: CookLine[]; basis: "selection" | "one_serving" }>;
type Selection = Pick<AcceptedRecipeSelection, "id" | "localDate" | "recipeRevisionId" | "ingredientSnapshot">;

const fromSnapshot = (sel: Selection): CookLine[] =>
  [...sel.ingredientSnapshot].sort((a, b) => a.seq - b.seq)
    .map(({ seq, name, quantity, unit, grams }) => ({ seq, name, quantity, unit, grams }));

export function selectionAmounts(selections: readonly Selection[], selectionId: string): CookAmounts | null {
  const sel = selections.find((r) => r.id === selectionId);
  return sel ? { lines: fromSnapshot(sel), basis: "selection" } : null;
}

export function recipeViewAmounts(recipe: Pick<CatalogRecipe, "revisionId" | "ingredients" | "servings">,
  selections: readonly Selection[] | null, date: string): CookAmounts {
  const matches = (selections ?? []).filter((r) => r.localDate === date && r.recipeRevisionId === recipe.revisionId);
  return matches.length === 1 ? { lines: fromSnapshot(matches[0]), basis: "selection" }
    : { lines: servingLines(recipe, 1), basis: "one_serving" };
}

/** Swaps keep the original grams and show the replacement in grams (never reusing the old unit). */
export function withSwaps(lines: readonly CookLine[], swaps: readonly AppliedSwap[]): (CookLine & { swappedFrom?: string })[] {
  return lines.map((line) => {
    const swap = swaps.find((r) => r.seq === line.seq);
    return !swap || line.grams === null ? line
      : { ...line, name: swap.name, swappedFrom: line.name, quantity: line.grams, unit: "g" };
  });
}

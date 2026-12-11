import type { RecipeCost } from "@/lib/shopping/pricing";

/** `cost` on a GET /api/recipes recipe (D7): the cost plus the currency its numbers are in. */
export type RecipeCostWire = RecipeCost & { currency: string | null };

function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
  } catch { return `${amount.toFixed(2)} ${currency}`; }
}

/**
 * The words a recipe card shows for a cost (D7). `batch` is the whole-package cost, shown apart
 * from the headline; it exists only for a fully priced recipe.
 */
export function recipeCostCopy(cost: RecipeCostWire): { headline: string; batch: string | null } {
  if (cost.status === "priced" && cost.perServing !== null && cost.currency) {
    return { headline: `${money(cost.perServing, cost.currency)} per serving`,
      batch: cost.wholePackages !== null
        ? `${money(cost.wholePackages, cost.currency)} to buy whole packages for one batch` : null };
  }
  if (cost.status === "partial") {
    return { headline: `Partial: ${cost.pricedIngredients} of ${cost.requiredIngredients} priced`, batch: null };
  }
  return { headline: "Price unknown", batch: null };
}

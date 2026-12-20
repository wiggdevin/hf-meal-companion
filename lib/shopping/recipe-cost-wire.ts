import { formatMoney } from "@/lib/shopping/labels";
import type { RecipeCost } from "@/lib/shopping/pricing";

export type RecipeCostWire = RecipeCost & { currency: string | null };
export function recipeCostCopy(cost: RecipeCostWire): { headline: string; batch: string | null } {
  if (cost.status === "priced" && cost.perServing !== null && cost.currency) {
    return {
      headline: `${formatMoney(cost.perServing, cost.currency)} per serving`,
      batch: cost.wholePackages !== null ? `${formatMoney(cost.wholePackages, cost.currency)} to buy whole packages for one batch` : null,
    };
  }
  return cost.status === "partial"
    ? { headline: `Partial: ${cost.pricedIngredients} of ${cost.requiredIngredients} priced`, batch: null }
    : { headline: "Price unknown", batch: null };
}

import type { RecipeCostWire } from "@/lib/shopping/recipe-cost-wire";
import { recipeCostCopy } from "@/lib/shopping/recipe-cost-wire";
import { formatMoney } from "@/lib/shopping/labels";
import { recipeProteinValue } from "@/lib/shopping/value";

/**
 * A recipe's price on its card (Phase 20 1a, D7): "$X per serving" with the whole-package batch
 * cost apart, "Partial: n of m priced", or "Price unknown". Absent `cost` (price book off, or the
 * price read failed) draws nothing. With the serving's protein, a fully priced recipe also shows
 * its cost per 30 g protein (1b B3, D4).
 */
export default function RecipeCostLine({ cost, protein = null }: { cost?: RecipeCostWire; protein?: number | null }) {
  if (!cost) return null;
  const { headline, batch } = recipeCostCopy(cost);
  const per30 = cost.currency ? recipeProteinValue(cost, protein) : null;
  return <span className="flex flex-col gap-0.5 tabular-nums" data-testid="recipe-cost">
    <span className={cost.status === "priced" ? "font-medium" : "text-muted"}>{headline}</span>
    {per30 !== null && <span className="text-muted">{formatMoney(per30, cost.currency)} per 30 g protein</span>}
    {batch && <span className="text-muted">{batch}</span>}
  </span>;
}

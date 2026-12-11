import type { RecipeCostWire } from "@/lib/shopping/recipe-cost-wire";
import { recipeCostCopy } from "@/lib/shopping/recipe-cost-wire";

/**
 * A recipe's price on its card (Phase 20 1a, D7): "$X per serving" with the whole-package batch
 * cost apart, "Partial: n of m priced", or "Price unknown". Absent `cost` (price book off, or the
 * price read failed) draws nothing.
 */
export default function RecipeCostLine({ cost }: { cost?: RecipeCostWire }) {
  if (!cost) return null;
  const { headline, batch } = recipeCostCopy(cost);
  return <span className="flex flex-col gap-0.5 tabular-nums" data-testid="recipe-cost">
    <span className={cost.status === "priced" ? "font-medium" : "text-muted"}>{headline}</span>
    {batch && <span className="text-muted">{batch}</span>}
  </span>;
}

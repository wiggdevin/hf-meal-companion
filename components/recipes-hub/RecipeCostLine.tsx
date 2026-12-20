import type { RecipeCostWire } from "@/lib/shopping/recipe-cost-wire";
import { recipeCostCopy } from "@/lib/shopping/recipe-cost-wire";
import { formatMoney } from "@/lib/shopping/labels";
import { recipeProteinValue } from "@/lib/shopping/value";

/** Price line for a recipe card (per serving, per 30 g protein, and optional batch cost). */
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

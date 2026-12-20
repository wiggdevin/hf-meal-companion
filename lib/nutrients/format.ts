// Single display rule for nutrients: null/non-finite -> "—", kcal to 0 dp, others to 1 dp.
import { NUTRIENT_UNITS, type NutrientCode } from "./codes";
const DECIMALS: Record<string, number> = { kcal: 0, g: 1, mg: 1, "µg": 1, ug: 1 };
export function formatAmount(code: NutrientCode, amount: number | null, unit: string): string {
  if (amount === null || !Number.isFinite(amount)) return "—";
  const shown = unit || NUTRIENT_UNITS[code];
  return `${amount.toFixed(DECIMALS[shown] ?? 1)} ${shown}`;
}

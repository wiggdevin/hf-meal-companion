/** Serving-aware stepper math and display labels for meal-card ingredients. Pure. */
import { formatGrams, shortLabel } from "@/lib/catalog/serving";
import type { FoodComponent } from "@/lib/types";

type StepPortion = { label: string; grams: number };
const GRAM_STEP = 25;
const MIN_PORTION_GRAMS = 1;
const COUNT = /^(\d+(?:\.\d+)?)\s+([a-z]+)/i;
const FRACTIONS: Record<string, string> = { "0.25": "¼", "0.5": "½", "0.75": "¾" };
const round2 = (n: number) => Math.round(n * 100) / 100;

const usable = (c: Pick<FoodComponent, "unit">, p: StepPortion | null | undefined): p is StepPortion =>
  c.unit === "g" && !!p && Number.isFinite(p.grams) && p.grams >= MIN_PORTION_GRAMS;

export const ingredientStep = (c: Pick<FoodComponent, "unit">, portion?: StepPortion | null) =>
  usable(c, portion) ? portion.grams : c.unit === "g" ? GRAM_STEP : c.unit === "cup" ? 0.25 : 1;

export function stepIngredientQty(c: Pick<FoodComponent, "unit" | "qty">, direction: -1 | 1, portion?: StepPortion | null): number {
  if (usable(c, portion)) {
    const count = c.qty / portion.grams;
    if (direction === 1) return round2((Math.floor(count + 1e-6) + 1) * portion.grams);
    const next = Math.ceil(count - 1e-6) - 1;
    return next >= 1 ? round2(next * portion.grams) : c.qty;
  }
  return Math.max(c.unit === "cup" ? 0.25 : 1, round2(c.qty + ingredientStep(c) * direction));
}

export function formatCount(value: number): string {
  const whole = Math.floor(value);
  const glyph = FRACTIONS[String(round2(value - whole))];
  return glyph ? (whole > 0 ? `${whole}${glyph}` : glyph) : String(round2(value));
}

export function ingredientQtyLabel(c: Pick<FoodComponent, "unit" | "qty">, portion: StepPortion | null | undefined, fallback: string): string {
  if (c.unit !== "g") return fallback;
  const grams = formatGrams(c.qty);
  if (!usable(c, portion)) return grams;
  const match = COUNT.exec(shortLabel(portion.label));
  const word = match ? match[2].toLowerCase() : "";
  if (!match || word.length > 6) return grams;
  const servings = (c.qty / portion.grams) * Number(match[1]);
  const quarters = Math.round(servings * 4);
  return quarters < 1 || Math.abs(servings * 4 - quarters) > 0.02 ? grams : `${formatCount(quarters / 4)} ${word} · ${grams}`;
}

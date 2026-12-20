/** Shared wording for partial (lower-bound) and unchecked nutrition counts. */
import type { CommitResult } from "@/lib/log-commit-client";
export type Bound = "exact" | "at-least" | "at-most";
export const PARTIAL_NOTE = "partial";
export const PARTIAL_DAY_LINE = "Includes a partly measured recipe.";
export const NUTRITION_UNCHECKED_COPY = "Saved. Nutrition not fully checked.";
export const boundWords = (bound: Bound | undefined): string =>
  bound === "at-least" ? "at least" : bound === "at-most" ? "at most" : "";
export const boundLabel = (bound: Bound | undefined): string => {
  const words = boundWords(bound);
  return words ? words[0].toUpperCase() + words.slice(1) : "";
};
export const withBound = (phrase: string, bound: Bound | undefined): string => {
  const words = boundWords(bound);
  return words ? `${words} ${phrase}` : phrase;
};
export const eatenBound = (partial: boolean): Bound => (partial ? "at-least" : "exact");
export const balanceBound = (partial: boolean, over: boolean): Bound =>
  !partial ? "exact" : over ? "at-least" : "at-most";
export const servingBound = (nutritionComplete: boolean): Bound => (nutritionComplete ? "exact" : "at-least");
export const proteinShortGrams = (gap: number | null | undefined): number | null => {
  if (typeof gap !== "number" || !Number.isFinite(gap) || gap >= 0) return null;
  const grams = Math.round(-gap);
  return grams > 0 ? grams : null;
};
export const commitNutritionUnchecked = (result: CommitResult | null | undefined): boolean =>
  result?.status === "ok" && "nutrition_unchecked" in result && result.nutrition_unchecked === true;

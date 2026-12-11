/**
 * The ingredient swap wire (Phase 20 2a R6, D11) and its pure maths, shared by the route and the
 * recipe view. A swap keeps the line's grams; its macros come from the swapped food per gram.
 */
import { z } from "zod";
import type { RulesToken } from "@/lib/foods/world/freshness";
import type { RecipeIngredient } from "@/lib/recipe-catalog/types";

export const MAX_SWAP_CANDIDATES = 6;

export const swapRequestBody = z.object({
  revisionId: z.string().min(1).max(80),
  seq: z.number().int().min(0).max(10_000),
  applied: z.array(z.object({ seq: z.number().int().min(0).max(10_000),
    foodRefId: z.string().min(1).max(80) })).max(100)
    // One swap per line: a repeated seq would silently keep the last one in the plate check.
    .refine((rows) => new Set(rows.map((row) => row.seq)).size === rows.length, "Each line takes one swap."),
}).strict();
export type SwapRequest = z.infer<typeof swapRequestBody>;

export type PerGram = Readonly<{ protein: number; carbs: number; fat: number; kcal: number }>;
export type SwapCandidate = Readonly<{ foodRefId: string; name: string; perGram: PerGram; token: RulesToken }>;
/** `reason` names why nothing is offered; `token` is the admission's, null when none ran. */
export type SwapAnswer = Readonly<{ candidates: SwapCandidate[]; token: RulesToken | null; reason?: string }>;

/** A swap the view holds: the line it replaces and the food that replaces it. */
export type AppliedSwap = Readonly<{ seq: number; foodRefId: string; name: string; perGram: PerGram; token: RulesToken }>;

export type MainMacro = "protein" | "carbs" | "fat";

/** Energy by Atwater factors (4/4/9): an estimate, labelled as one wherever it is shown. */
export function perGramFrom(per100: { protein: number; carbs: number; fat: number }): PerGram {
  const protein = per100.protein / 100;
  const carbs = per100.carbs / 100;
  const fat = per100.fat / 100;
  return { protein, carbs, fat, kcal: protein * 4 + carbs * 4 + fat * 9 };
}

/** The macro with the largest share of energy; null with no energy at all. */
export function mainMacro(macros: { protein: number; carbs: number; fat: number }): MainMacro | null {
  const shares: [MainMacro, number][] = [["protein", macros.protein * 4], ["carbs", macros.carbs * 4], ["fat", macros.fat * 9]];
  const best = shares.reduce((a, b) => (b[1] > a[1] ? b : a));
  return best[1] > 0 ? best[0] : null;
}

const known = (line: RecipeIngredient, code: "protein" | "carbs" | "fat"): number | null => {
  const value = line.nutrition[code];
  return !value || value.status === "unknown" || value.value === null || !Number.isFinite(value.value)
    ? null : value.value;
};

/** A line's own macros per gram (its authored totals ÷ its grams), or null when any is unknown. */
export function linePerGram(line: RecipeIngredient): Omit<PerGram, "kcal"> | null {
  const [protein, carbs, fat] = [known(line, "protein"), known(line, "carbs"), known(line, "fat")];
  if (protein === null || carbs === null || fat === null || line.grams === null || !(line.grams > 0)) return null;
  return { protein: protein / line.grams, carbs: carbs / line.grams, fat: fat / line.grams };
}

export type ServingMacros = { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null };

/**
 * One serving's macros with the swaps applied: each swapped line's own totals out, the swapped
 * food's per-gram macros × the line's grams in, divided by servings. A swapped line whose own
 * total is unknown leaves that macro unknown (never a guess).
 */
export function swappedServing(serving: ServingMacros, ingredients: readonly RecipeIngredient[],
  servings: number, swaps: readonly AppliedSwap[]): ServingMacros {
  const next = { ...serving };
  for (const swap of swaps) {
    const line = ingredients.find((item) => item.seq === swap.seq);
    if (!line || line.grams === null || !(servings > 0)) return { kcal: null, protein: null, carbs: null, fat: null };
    for (const code of ["kcal", "protein", "carbs", "fat"] as const) {
      const own = line.nutrition[code];
      const ownValue = own && own.status !== "unknown" && own.value !== null ? own.value : null;
      const current = next[code];
      next[code] = current === null || ownValue === null ? null
        : Math.max(0, current + (swap.perGram[code] * line.grams - ownValue) / servings);
    }
  }
  return next;
}

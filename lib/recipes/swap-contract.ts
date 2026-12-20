import { z } from "zod";
import type { RulesToken } from "@/lib/foods/world/freshness";
import type { RecipeIngredient } from "@/lib/recipe-catalog/types";

export const MAX_SWAP_CANDIDATES = 6;
export const swapRequestBody = z.object({
  revisionId: z.string().min(1).max(80),
  seq: z.number().int().min(0).max(10_000),
  applied: z.array(z.object({ seq: z.number().int().min(0).max(10_000), foodRefId: z.string().min(1).max(80) })).max(100)
    .refine((rows) => new Set(rows.map((r) => r.seq)).size === rows.length, "Each line takes one swap."),
}).strict();
export type SwapRequest = z.infer<typeof swapRequestBody>;
export type PerGram = Readonly<{ protein: number; carbs: number; fat: number; kcal: number }>;
export type SwapCandidate = Readonly<{ foodRefId: string; name: string; perGram: PerGram; token: RulesToken }>;
export type SwapAnswer = Readonly<{ candidates: SwapCandidate[]; token: RulesToken | null; reason?: string }>;
export type AppliedSwap = Readonly<{ seq: number; foodRefId: string; name: string; perGram: PerGram; token: RulesToken }>;
export type MainMacro = "protein" | "carbs" | "fat";
export type ServingMacros = { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null };

export const perGramFrom = (per100: { protein: number; carbs: number; fat: number }): PerGram => {
  const [protein, carbs, fat] = [per100.protein / 100, per100.carbs / 100, per100.fat / 100];
  return { protein, carbs, fat, kcal: protein * 4 + carbs * 4 + fat * 9 };
};
export function mainMacro(macros: { protein: number; carbs: number; fat: number }): MainMacro | null {
  const shares: [MainMacro, number][] = [["protein", macros.protein * 4], ["carbs", macros.carbs * 4], ["fat", macros.fat * 9]];
  const best = shares.reduce((a, b) => (b[1] > a[1] ? b : a));
  return best[1] > 0 ? best[0] : null;
}
const known = (line: RecipeIngredient, code: "protein" | "carbs" | "fat") => {
  const v = line.nutrition[code];
  return !v || v.status === "unknown" || v.value === null || !Number.isFinite(v.value) ? null : v.value;
};
export function linePerGram(line: RecipeIngredient): Omit<PerGram, "kcal"> | null {
  const [p, c, f] = [known(line, "protein"), known(line, "carbs"), known(line, "fat")];
  return p === null || c === null || f === null || line.grams === null || !(line.grams > 0)
    ? null : { protein: p / line.grams, carbs: c / line.grams, fat: f / line.grams };
}
export function swappedServing(serving: ServingMacros, ingredients: readonly RecipeIngredient[],
  servings: number, swaps: readonly AppliedSwap[]): ServingMacros {
  const next = { ...serving };
  for (const swap of swaps) {
    const line = ingredients.find((i) => i.seq === swap.seq);
    if (!line || line.grams === null || !(servings > 0)) return { kcal: null, protein: null, carbs: null, fat: null };
    for (const code of ["kcal", "protein", "carbs", "fat"] as const) {
      const own = line.nutrition[code];
      const ownVal = own && own.status !== "unknown" && own.value !== null ? own.value : null;
      next[code] = next[code] === null || ownVal === null ? null
        : Math.max(0, next[code]! + (swap.perGram[code] * line.grams - ownVal) / servings);
    }
  }
  return next;
}

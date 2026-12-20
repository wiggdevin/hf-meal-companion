/** Adapts a grounded DocumentMatch into a ComposedMeal for "Use for this meal". Pure. */
import type { ComposedMeal } from "@/lib/coach/compose";
import { fitNote, fitsTarget } from "@/lib/coach/compose-size";
import type { DocumentMatch } from "@/lib/plan/document-types";
import type { Macros } from "@/lib/types";

const per = (value: number | null, grams: number) => Math.round((value ?? 0) * grams) / 100;

export function documentMeal(match: DocumentMatch, slot: string, target: Macros | undefined): ComposedMeal {
  const bar = target ?? { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  const fits = fitsTarget(match.totals, bar);
  return {
    wish: match.title, slot, flagged: [], totals: match.totals, target: bar,
    fitsTarget: fits, fitNote: fits ? null : fitNote(match.totals, bar),
    items: match.items.map((item) => ({
      name: item.name, foodRefId: item.foodRefId, catalogFoodRevisionId: item.catalogFoodRevisionId,
      grams: item.grams, kcalPer100g: item.kcalPer100g, proteinPer100g: item.proteinPer100g,
      carbsPer100g: item.carbsPer100g, fatPer100g: item.fatPer100g, verdict: item.verdict,
      macros: {
        kcal: per(item.kcalPer100g, item.grams), protein: per(item.proteinPer100g, item.grams),
        carbs: per(item.carbsPer100g, item.grams), fat: per(item.fatPer100g, item.grams),
      },
    })),
  };
}

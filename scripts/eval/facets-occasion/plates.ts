import type { Food } from "@/lib/foods";
import type { MealOccasion } from "@/lib/foods/occasion-gate";
import { foodKey } from "@/lib/meals/parts";
import { bestPerAnchor, byScore, rankPlates } from "@/lib/meals/plate";
import type { MealEvidence } from "@/lib/meals/snapshot";
import type { Macros } from "@/lib/types";
import type { FacetScores, GeneratedPlate, PantryItem, PlateGenerator } from "./metrics";

const DATES = ["2026-10-05", "2026-10-06", "2026-10-07"] as const;
const TARGETS: Record<MealOccasion, Macros> = {
  breakfast: { kcal: 500, protein: 30, carbs: 55, fat: 15 }, lunch: { kcal: 650, protein: 40, carbs: 70, fat: 20 },
  dinner: { kcal: 650, protein: 40, carbs: 70, fat: 20 }, snack: { kcal: 300, protein: 15, carbs: 30, fat: 10 },
};
export const pantryFood = (item: PantryItem): Food => ({
  id: item.id, name: item.food.name, role: item.role, unit: "g", status: "eats", updatedAt: "2026-10-05",
  perUnit: { protein: item.per100g.protein / 100, carbs: item.per100g.carbs / 100, fat: item.per100g.fat / 100 },
});
export function pantryEvidence(foods: readonly Food[], facets: FacetScores): MealEvidence {
  const byKey: Record<string, Partial<Record<MealOccasion, number>>> = {};
  for (const f of foods) if (facets[f.id]) byKey[foodKey(f)] = { ...facets[f.id] };
  return { accountId: "occasion-eval", computedAt: "2026-10-05T00:00:00.000Z", history: {}, facets: byKey };
}
export const rankPlatesGenerator: PlateGenerator = (pantry, occasion, facets): GeneratedPlate[] => {
  const foods = pantry.map(pantryFood), evidence = pantryEvidence(foods, facets);
  const seen = new Set<string>(), out: GeneratedPlate[] = [];
  for (const date of DATES) {
    const { plates } = rankPlates({ date, slot: "meal-1", occasion, target: TARGETS[occasion], foods, evidence });
    for (const p of bestPerAnchor(plates).sort(byScore).slice(0, 3)) {
      if (!seen.has(p.key)) { seen.add(p.key); out.push({ occasion, foodIds: p.rows.map((r) => r.food.id) }); }
    }
  }
  return out;
};

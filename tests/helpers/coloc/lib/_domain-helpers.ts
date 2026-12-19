import type { Food } from "@/lib/foods";
import type { FoodComponent, LoggedFood, Macros } from "@/lib/types";

export const ZERO_MACROS: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
export const m = (kcal: number, protein: number, carbs: number, fat: number): Macros =>
  ({ kcal, protein, carbs, fat });
export const comp = (
  name: string, qty: number, unit: FoodComponent["unit"], role: FoodComponent["role"], macros: Macros,
): FoodComponent => ({ name, qty, unit, role, macros });

const PER_UNIT: Record<Exclude<Food["role"], "free">, Food["perUnit"]> = {
  protein: { protein: 0.25, carbs: 0, fat: 0.04 },
  carb: { protein: 0.02, carbs: 0.28, fat: 0 },
  fat: { protein: 0, carbs: 0, fat: 0.2 },
};
export const makeFood = (id: string, role: Exclude<Food["role"], "free">, extra?: Partial<Food>): Food => ({
  id, name: id, role, unit: "g", perUnit: PER_UNIT[role], status: "eats",
  updatedAt: "2026-09-20T12:00:00Z", ...extra,
});
export const makeExtra = (id: string, over: Partial<LoggedFood> = {}): LoggedFood => ({
  id, foodId: "f", name: id, portionLabel: "serving", qty: 1, grams: 100,
  macros: ZERO_MACROS, at: "2026-09-20T12:00:00Z", ...over,
});

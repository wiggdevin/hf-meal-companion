/** Legacy Floor Day meal fixture kept solely for unit/safety tests. */
import { macroKcal } from "@/lib/scaling";
import type { FoodComponent, Macros, Meal, MealTag, SlotId } from "@/lib/types";

type ItemSpec = readonly [string, number, FoodComponent["unit"], FoodComponent["role"], number, number, number];

const macros = (protein: number, carbs: number, fat: number): Macros => ({ protein, carbs, fat, kcal: macroKcal({ protein, carbs, fat }) });
const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

function buildFloorMeal(slot: SlotId, name: string, items: readonly ItemSpec[], tags: readonly MealTag[]): Meal {
  const components: FoodComponent[] = items.map(([n, qty, unit, role, p, c, f]) => ({ name: n, qty, unit, role, macros: macros(p, c, f) }));
  const t = components.reduce((a, x) => ({
    protein: a.protein + x.macros.protein, carbs: a.carbs + x.macros.carbs, fat: a.fat + x.macros.fat,
  }), { protein: 0, carbs: 0, fat: 0 });
  return { id: `${slot}--${slugify(name)}`, name, slot, components, macros: macros(t.protein, t.carbs, t.fat), prepMinutes: 5, tags: [...tags] };
}

export const FLOOR_DAY_MEALS: Meal[] = [
  buildFloorMeal("meal-1", "4 eggs + banana", [
    ["Eggs ×4", 4, "whole", "protein", 26, 0, 20], ["Banana", 1, "whole", "carb", 0, 29, 0],
  ], ["floor-day", "no-cook"]),
  buildFloorMeal("meal-2", "Albacore + sweet potato + avocado mayo", [
    ["Canned albacore, drained", 5, "oz", "protein", 35, 0, 2], ["Sweet potato, microwaved", 1, "cup", "carb", 0, 40, 0],
    ["Avocado mayo", 2, "tbsp", "fat", 0, 0, 18],
  ], ["floor-day", "no-cook"]),
  buildFloorMeal("meal-3", "Pre-cooked chicken + rice + olive oil", [
    ["Chicken breast, pre-cooked", 6, "oz", "protein", 45, 0, 6], ["White rice, microwave pouch", 1, "cup", "carb", 0, 36, 0],
    ["Olive oil", 1, "tbsp", "fat", 0, 0, 8],
  ], ["floor-day", "no-cook", "leftovers-friendly"]),
];

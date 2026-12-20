/** Shared conversion from bundled universe row to plate `Food` (server and phone agree by construction). */
import type { DbFood } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import { inferFoodRole } from "@/lib/foods/role";

export const UNIVERSE_FOOD_PREFIX = "universe:";
export const universePoolId = (id: string): string => `${UNIVERSE_FOOD_PREFIX}${id}`;
export const universeIdOf = (poolId: string): string | null =>
  poolId.startsWith(UNIVERSE_FOOD_PREFIX) ? poolId.slice(UNIVERSE_FOOD_PREFIX.length) || null : null;

export function universeFood(row: DbFood): Food {
  const perUnit = { protein: row.per100g.protein / 100, carbs: row.per100g.carbs / 100, fat: row.per100g.fat / 100 };
  return { id: row.id, name: row.name, role: inferFoodRole(row.name, perUnit), unit: "g", perUnit, status: "neutral", updatedAt: "1970-01-01" };
}

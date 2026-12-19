/** Wire food key carried on generated plate components for exact taste-profile matching. Pure. */
import type { Food } from "@/lib/foods";

export const FOOD_KEY_MAX = 160;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUNDLED = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function componentFoodKey(food: Pick<Food, "id" | "catalogFoodId">): string | undefined {
  const id = typeof food.id === "string" ? food.id.trim() : "";
  const universe = /^universe:(.+)$/.exec(id);
  const key = /^catalog:\d{1,15}$/.test(id) ? id
    : universe ? `food:${universe[1]}`
    : id ? `food:${id}`
    : typeof food.catalogFoodId === "number" ? `catalog:${food.catalogFoodId}` : undefined;
  return key && parseFoodKey(key) ? key : undefined;
}

export type ParsedFoodKey = { kind: "catalog"; catalogFoodId: number } | { kind: "food"; id: string };

export function parseFoodKey(key: unknown): ParsedFoodKey | null {
  if (typeof key !== "string" || key.length > FOOD_KEY_MAX) return null;
  const catalog = /^catalog:(\d{1,15})$/.exec(key);
  if (catalog) {
    const id = Number(catalog[1]);
    return Number.isSafeInteger(id) && id > 0 ? { kind: "catalog", catalogFoodId: id } : null;
  }
  const food = /^food:(.+)$/.exec(key);
  return food && (UUID.test(food[1]) || BUNDLED.test(food[1])) ? { kind: "food", id: food[1] } : null;
}

export function isFoodKey(key: unknown): key is string {
  return parseFoodKey(key) !== null;
}

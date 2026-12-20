import { dbFood } from "@/lib/food-db";
import { STARTERS, starterFood, type Starter } from "@/lib/foods/starter";
import { accountUnitGrams, legacyWriterUnitGrams } from "@/lib/foods/unit-grams";
import { uuidV5 } from "@/lib/foods/uuid5";
import { perUnitTo100g } from "@/lib/units";

const LEGACY_FOOD_NAMESPACE = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

export type StarterUserFoodRow = {
  id: string; kind: string; name: string; brand: string | null; ingredients_text: string | null;
  allergen_tags: string[] | null; catalog_food_id: number | null; deleted_at: string | null;
  per_100g: Record<string, unknown> | null;
};

async function verifiedStarterIdentity(userId: string, row: StarterUserFoodRow) {
  if (row.kind !== "custom" || row.deleted_at !== null || row.brand !== null || row.ingredients_text !== null
    || row.catalog_food_id !== null || row.allergen_tags?.length !== 0) return null;
  const starter = STARTERS.find((item) => dbFood(item.id)?.name === row.name);
  if (!starter) return null;
  const food = starterFood(starter.id, "eats");
  const grams = accountUnitGrams(food);
  if (grams === null) return null;
  const expected = perUnitTo100g(food.perUnit, grams);
  const legacyGrams = legacyWriterUnitGrams(food);
  const accepted = legacyGrams === null || legacyGrams <= 0 || legacyGrams === grams
    ? [expected] : [expected, perUnitTo100g(food.perUnit, legacyGrams)];
  const expectedId = await uuidV5(LEGACY_FOOD_NAMESPACE, `legacy-food:${userId}:${food.id}`);
  return row.id === expectedId ? { starter, expected, accepted } : null;
}

export async function verifiedStarterForUserFood(userId: string, row: StarterUserFoodRow): Promise<Starter | null> {
  const stored = row.per_100g;
  if (!stored) return null;
  const identity = await verifiedStarterIdentity(userId, row);
  if (!identity) return null;
  const matches = (expected: Record<string, number>) => Object.keys(stored).length === Object.keys(expected).length
    && Object.entries(expected).every(([k, v]) => stored[k] === v);
  return identity.accepted.some(matches) ? identity.starter : null;
}

export async function repairableLegacyStarterNutrition(
  userId: string, row: StarterUserFoodRow,
): Promise<Record<string, number> | null> {
  if (!row.per_100g || Object.keys(row.per_100g).length !== 0) return null;
  const identity = await verifiedStarterIdentity(userId, row);
  return identity?.starter.id === "whey-protein-powder" ? identity.expected : null;
}

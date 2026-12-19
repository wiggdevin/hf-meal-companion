/** Pure derivation of universe item roles, plate parts, policy categories, and deterministic allergen states. */
import { policyCategoriesFor, type PolicyCategoryKey } from "@/lib/catalog/category-map";
import { dbFood, type DbFood } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import { universeFood } from "@/lib/foods/universe/food";
import { partsOf, type Part } from "@/lib/meals/parts";
import { ALLERGEN_RULES, allergenFinding, deriveEvidence, type StoredAllergenEvidence } from "@/lib/policy/allergens";
import type { PolicyEvidence } from "@/lib/policy/constraints";
import type { UniverseEntry } from "@/lib/foods/universe/manifest";

export type AllergenState = "listed" | "clear" | "unknown";
export const ALLERGEN_KEYS = Object.keys(ALLERGEN_RULES);
export type UniverseItem = {
  entry: UniverseEntry; row: DbFood; food: Food; parts: Part[];
  policyCategories: PolicyCategoryKey[]; allergens: Readonly<Record<string, AllergenState>>;
};

// Keep "prepared with calcium sulfate" readable for plain tofu rows.
const SR_DISCLOSES = /\badditives?\b|\bprepared\b(?! with calcium sulfate)|\bsweetened\b|\bseasoned\b|\bflavou?red\b|\bfortified\b/i;
export const clearanceName = (row: Pick<DbFood, "name" | "sr">): string | null => SR_DISCLOSES.test(row.sr) ? null : row.name;

const storedNameEvidence = (row: DbFood): Record<string, StoredAllergenEvidence> =>
  Object.fromEntries(ALLERGEN_KEYS.map((key) => [key, deriveEvidence(key, { ingredientsText: null, labelComplete: false, foodName: row.name })]));

export const universePolicyEvidence = (item: Pick<UniverseItem, "row" | "policyCategories">): PolicyEvidence => ({
  foodRefId: null, allergenTags: null, category: [...item.policyCategories],
  onEatsList: false, onAvoidList: false, foodName: item.row.sr,
  wholeFoodName: clearanceName(item.row), allergenEvidence: storedNameEvidence(item.row),
});

function allergenStates(row: DbFood): Record<string, AllergenState> {
  const evidence = universePolicyEvidence({ row, policyCategories: [] });
  return Object.fromEntries(ALLERGEN_KEYS.map((key) => {
    const { outcome } = allergenFinding(key, {
      stored: evidence.allergenEvidence?.[key], foodName: evidence.foodName, wholeFoodName: evidence.wholeFoodName,
    });
    return [key, outcome === "present" ? "listed" : outcome === "absent" ? "clear" : "unknown"];
  }));
}

const cache = new Map<string, UniverseItem>();
export function deriveItem(entry: UniverseEntry): UniverseItem | null {
  const hit = cache.get(entry.id);
  if (hit && hit.entry === entry) return hit;
  const row = dbFood(entry.id);
  if (!row) return null;
  const food = universeFood(row);
  const item: UniverseItem = {
    entry, row, food, parts: partsOf(food),
    policyCategories: policyCategoriesFor({ description: row.sr, category: row.srCategory ?? null }),
    allergens: allergenStates(row),
  };
  cache.set(entry.id, item);
  return item;
}

export const clearShare = (items: readonly UniverseItem[], key: string): number =>
  items.length ? items.filter((item) => item.allergens[key] === "clear").length / items.length : 0;

import type { Food } from "@/lib/foods";
import type { FoodSearchHit } from "@/lib/server/catalog";

export const NOOP = () => {};
export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const PROD_URL = "https://fivatgdpuenszxxnijpc.supabase.co";
export const BRANCH_URL = "https://abcdefghijklmnopqrst.supabase.co";
export const FOOD_PREF_REFS_KEY = "meal-companion:food-pref-refs";
export const makeFood = (over: Partial<Food> = {}): Food => ({
  id: "chicken", name: "Chicken breast, cooked", role: "protein", unit: "g",
  perUnit: { protein: 0.31, carbs: 0, fat: 0.036 }, status: "eats", updatedAt: "2026-09-20T00:00:00.000Z", ...over,
});
export const profileWith = (avoid_allergens: string[] = []) => ({
  profile: { avoid_allergens, avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null }, rev: 1,
});
export const seedPrefRefs = (userId: string, foodId: string, refs: Record<string, unknown>) =>
  localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({ [userId]: { [foodId]: refs } }));
export const makeSearchHit = (catalogFoodId: number, extra: Partial<FoodSearchHit> = {}): FoodSearchHit => ({
  catalogFoodId, revisionId: catalogFoodId * 10, description: `Yogurt plain ${catalogFoodId}`, brand: null,
  source: "fdc_sr_legacy", qualityClass: "analytical", qualityFlags: [], prepState: null, score: 0.9,
  prefStatus: null, policyCategories: [], policy: { verdict: "allowed" },
  kcalPer100g: 60, per100g: null, portions: [], defaultPortion: null, ...extra,
});
export function deferred<T>() {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>((done) => { resolve = done; }), resolve };
}

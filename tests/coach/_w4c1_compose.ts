import { vi } from "vitest";
import { composeMeal } from "@/lib/coach/compose";
import type { FoodHit } from "@/lib/coach/executors";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

export const REF = (n: string) => `3f1b1a2c-0000-4000-8000-0000000000${n}`;
export const OPEN_PROFILE: ConstraintProfile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] };

export const mkHit = (
  ref: string, name: string, kcal: number, protein: number, carbs: number, fat: number,
  extra: Partial<FoodHit> = {},
): FoodHit => ({
  foodRefId: REF(ref), name, brand: null, kcalPer100g: kcal, proteinPer100g: protein,
  carbsPer100g: carbs, fatPer100g: fat, prefStatus: "eats", catalogFoodRevisionId: null,
  allergenTags: [], category: null, ...extra,
});
export const eatsHit = (ref: string, name: string, [p, c, f]: [number, number, number]): FoodHit =>
  mkHit(ref, name, p * 4 + c * 4 + f * 9, p, c, f);

export const chicken = mkHit("c1", "Chicken breast, roasted", 165, 31, 0, 3.6, { catalogFoodRevisionId: 11 });
export const rice = eatsHit("r1", "Rice, white, cooked", [2.7, 28, 0.3]);
export const cornWrap = mkHit("w2", "Tortilla, corn", 220, 6, 45, 3, { catalogFoodRevisionId: 13 });
export const avocado = mkHit("a1", "Avocado, raw", 160, 2, 9, 15, { catalogFoodRevisionId: 14 });
export const searchMap = (byTerm: Record<string, FoodHit[]>) => vi.fn(async (_u: string, q: string) => byTerm[q] ?? []);

export const runCompose = (
  wish: string, byTerm: Record<string, FoodHit[]>,
  opts: {
    target?: { kcal: number; protein: number; carbs: number; fat: number };
    eats?: readonly string[]; profile?: ConstraintProfile;
    slot?: string; slotClock?: string; anchorProtein?: string; exclude?: string[];
  } = {},
) => composeMeal("u1", {
  wish, target: opts.target ?? { kcal: 500, protein: 30, carbs: 50, fat: 15 },
  ...(opts.slot ? { slot: opts.slot } : {}),
  ...(opts.slotClock ? { slotClock: opts.slotClock } : {}),
  ...(opts.anchorProtein ? { anchorProtein: opts.anchorProtein } : {}),
  ...(opts.exclude ? { exclude: opts.exclude } : {}),
}, opts.profile ?? TEST_PROFILE, {
  searchFoods: searchMap(byTerm),
  ...(opts.eats !== undefined ? { eatsNames: async () => [...opts.eats!] } : {}),
});
export const namesOf = (m: Awaited<ReturnType<typeof runCompose>>) => m.items.map((i) => i.name);

import type { BlockHydrationContext } from "@/lib/coach/blocks";
import type { FoodIdeasBlockV1 } from "@/lib/coach/ui-blocks";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

export const legacyMeal = {
  wish: "rice bowl", slot: null, items: [], flagged: [], fitsTarget: true,
  totals: { kcal: 300, protein: 20, carbs: 40, fat: 8 }, target: { kcal: 300, protein: 20, carbs: 40, fat: 8 },
};
export function makeIdea(name: string, foodRefId: string,
  over: { foodKey?: string; wish?: string; items?: FoodIdeasBlockV1["ideas"][number]["items"] } = {},
): FoodIdeasBlockV1["ideas"][number] {
  return {
    wish: over.wish ?? name, slot: "meal-2", flagged: [], fitsTarget: true,
    items: over.items ?? [{
      name, foodRefId, catalogFoodRevisionId: 71, grams: 180, kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28,
      fatPer100g: 0.3, macros: { kcal: 234, protein: 4.9, carbs: 50.4, fat: 0.5 }, verdict: "allowed" as const,
      ...(over.foodKey ? { foodKey: over.foodKey } : {}),
    }],
    totals: { kcal: 234, protein: 4.9, carbs: 50.4, fat: 0.5 }, target: { kcal: 400, protein: 30, carbs: 50, fat: 10 },
  } as unknown as FoodIdeasBlockV1["ideas"][number];
}
export const makeHydrationCtx = (id: string, over: Partial<BlockHydrationContext> = {}): BlockHydrationContext => ({
  admin: {} as BlockHydrationContext["admin"], userId: "u1", date: "2026-09-19", tz: "America/Denver",
  context: null, profile: TEST_PROFILE, newId: () => id, ...over,
});
export const eligibleRecipe = (over: Record<string, unknown> = {}) =>
  ({ ...pilotRecipes()[0], eligibility: { status: "eligible" as const, reasons: [] }, ...over });

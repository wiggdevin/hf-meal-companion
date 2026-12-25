// @vitest-environment jsdom
// JA-005: pure admission and empty-state guidance tests for lib/meals/swap-recipes.ts.
import { describe, expect, it } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { FOOD_PREF_REFS_KEY } from "@/lib/foods/prefs-client";
import { admittedSwapRecipes, emptySwapGuidance, hasUsableRecipeNutrition, recipeAvoidedLocally,
  scaledRecipeIngredients, sizedRecipeMacros, swapRecipeQuery } from "@/lib/meals/swap-recipes";
import type { RecipeCandidate, RecipeNutrient } from "@/lib/recipe-catalog/types";
import { makeFood } from "./_helpers";
const K = "rules:v1:[]", n = (value: number | null, status: RecipeNutrient["status"] = "known"): RecipeNutrient =>
  ({ value, status, sourceRevisionId: 10 });
const macros = { kcal: n(500), protein: n(35), carbs: n(50), fat: n(16) };
const recipe = (o: Partial<RecipeCandidate> & { recipeId: string; revisionId: string; name: string }): RecipeCandidate => ({
  sourceKind: "shared", publicationState: "published", withdrawalReason: null, cuisine: "Mediterranean",
  dishTags: ["lunch"], activeMinutes: 10, totalMinutes: 20, effort: "minimal", servings: 2, yieldGrams: 600,
  yieldStatus: "known", minServingFraction: 0.5, maxServingFraction: 2,
  ingredients: [{ seq: 1, name: "Chicken breast, cooked", foodRefId: "ref-chicken", catalogFoodRevisionId: 10,
    quantity: 200, unit: "g", grams: 200, state: "cooked", required: true, purchaseGrams: 200,
    purchaseConversionStatus: "known", nutrition: macros, allergenEvidence: {} }],
  steps: [{ seq: 1, text: "Cook and serve." }], nutritionPerServing: macros,
  source: { author: "Kitchen", sourceUrl: null, rightsKind: "original", rightsRecord: "orig-1",
    sourceRevision: "1", kitchenTested: true },
  eligibility: { status: "eligible", reasons: [] }, ruleMark: null, ruleMarkRulesKey: K, ...o });
describe("JA-005: lib/meals/swap-recipes", () => {
  it("builds queries, admits valid recipes in server order, fails closed, blocks local Avoid, scales, explains empty", () => {
    const r1 = recipe({ recipeId: "r1", revisionId: "v1", name: "Herb chicken bowl" });
    const r2 = recipe({ recipeId: "r2", revisionId: "v2", name: "Lentil soup" });
    const bad = [recipe({ recipeId: "r3", revisionId: "v3", name: "Draft", publicationState: "draft" }),
      recipe({ recipeId: "r4", revisionId: "v4", name: "Link", source: { ...r1.source, rightsKind: "link_only" } }),
      recipe({ recipeId: "r5", revisionId: "v5", name: "Unjudged", ruleMark: undefined }),
      recipe({ recipeId: "r6", revisionId: "v6", name: "No fat", nutritionPerServing: { ...macros, fat: n(null, "unknown") } })];
    const adm = admittedSwapRecipes({ recipes: [r2, ...bad, r1], responseJudgedKey: K, phoneRulesKey: K,
      stale: false, foods: {}, target: { kcal: 600, protein: 40, carbs: 60, fat: 20 } });
    const per = { protein: 31, carbs: 0, fat: 3.6 };
    const byRef = { a2: makeFood("a2", "My poultry", "protein", per, { status: "avoid" }) };
    const sized = sizedRecipeMacros(r1, 750), baseE = { isOpenWorld: false, recipeLimitations: [] };
    const e0 = emptySwapGuidance({ ...baseE, eatsCount: 0, recipesOn: false, rulesExcludedCount: 0, recipeExcludedCount: 0 });
    const e1 = emptySwapGuidance({ ...baseE, eatsCount: 0, recipesOn: true, rulesExcludedCount: 0, recipeExcludedCount: 2,
      recipeLimitations: ["Some recipes conflict with your Avoid list or food rules."] });
    const e2 = emptySwapGuidance({ ...baseE, eatsCount: 5, recipesOn: false, rulesExcludedCount: 3, recipeExcludedCount: 0 });
    expect([swapRecipeQuery("meal-1", "08:00"), swapRecipeQuery("meal-3", "13:00"), swapRecipeQuery("meal-4", "19:00"),
      swapRecipeQuery("meal-1", "02:30"), swapRecipeQuery("post-refuel", "10:00"), adm.rulesUnchecked,
      adm.recipes.map((e) => e.recipe.recipeId), adm.excludedCount, hasUsableRecipeNutrition(bad[3]),
      admittedSwapRecipes({ recipes: [r1], responseJudgedKey: K, phoneRulesKey: K, stale: true, foods: {},
        target: { kcal: 500, protein: 35, carbs: 50, fat: 16 } }),
      admittedSwapRecipes({ recipes: [r1], responseJudgedKey: "unjudged-recipe-rules", phoneRulesKey: K, stale: false,
        foods: {}, target: { kcal: 500, protein: 35, carbs: 50, fat: 16 } }),
      recipeAvoidedLocally(r1, { a1: makeFood("a1", "Chicken breast", "protein", per, { status: "avoid" }) }),
      recipeAvoidedLocally(r1, byRef), sized.servingFraction, sized.macros, scaledRecipeIngredients(r1, 1.5),
      e0.nextStep, e1.body, e1.nextStep, e2.nextStep]).toEqual([{ query: "breakfast", limit: 8 },
      { query: "lunch", limit: 8 }, { query: "dinner", limit: 8 }, { query: "", limit: 8 }, null, false, ["r2", "r1"], 4, false,
      { recipes: [], rulesUnchecked: true, excludedCount: 1 }, { recipes: [], rulesUnchecked: true, excludedCount: 1 },
      true, false, 1.5, { kcal: 750, protein: 52.5, carbs: 75, fat: 24 },
      [{ seq: 1, name: "Chicken breast, cooked", quantity: 150, unit: "g", kcal: 375 }],
      { label: "Add foods", href: "/foods" }, "Some recipes conflict with your Avoid list or food rules.",
      { label: "Review food rules", href: "/foods#avoids" }, { label: "Review food rules", href: "/foods#avoids" }]);
    const account = bindAccount("11111111-1111-4111-8111-111111111111");
    try { localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({ [account.userId]:
      { a2: { userRefId: "ref-chicken", syncedAt: "2026-12-13", status: "avoid", note: null } } }));
    expect(recipeAvoidedLocally(r1, byRef)).toBe(true); } finally { localStorage.clear(); unbindAccount(); }
  });
});

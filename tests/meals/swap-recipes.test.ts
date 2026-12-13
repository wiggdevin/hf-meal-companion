/**
 * JA-005: pure admission and empty-state guidance tests for lib/meals/swap-recipes.ts.
 */
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { FOOD_PREF_REFS_KEY, type FoodPrefRefCache } from "@/lib/foods/prefs-client";
import {
  admittedSwapRecipes, emptySwapGuidance, hasUsableRecipeNutrition, recipeAvoidedLocally,
  scaledRecipeIngredients, sizedRecipeMacros, swapRecipeQuery,
} from "@/lib/meals/swap-recipes";
import type { RecipeCandidate, RecipeNutrient } from "@/lib/recipe-catalog/types";

const RULES_KEY = "rules:v1:[]";

function n(value: number | null, status: RecipeNutrient["status"] = "known"): RecipeNutrient {
  return { value, status, sourceRevisionId: 10 };
}

function recipe(overrides: Partial<RecipeCandidate> & { recipeId: string; revisionId: string; name: string }): RecipeCandidate {
  const macros = { kcal: n(500), protein: n(35), carbs: n(50), fat: n(16) };
  return {
    sourceKind: "shared",
    publicationState: "published",
    withdrawalReason: null,
    cuisine: "Mediterranean",
    dishTags: ["lunch"],
    activeMinutes: 10,
    totalMinutes: 20,
    effort: "minimal",
    servings: 2,
    yieldGrams: 600,
    yieldStatus: "known",
    minServingFraction: 0.5,
    maxServingFraction: 2,
    ingredients: [
      {
        seq: 1, name: "Chicken breast, cooked", foodRefId: "ref-chicken", catalogFoodRevisionId: 10,
        quantity: 200, unit: "g", grams: 200, state: "cooked", required: true,
        purchaseGrams: 200, purchaseConversionStatus: "known",
        nutrition: macros, allergenEvidence: {},
      },
    ],
    steps: [{ seq: 1, text: "Cook and serve." }],
    nutritionPerServing: macros,
    source: {
      author: "Kitchen", sourceUrl: null, rightsKind: "original",
      rightsRecord: "orig-1", sourceRevision: "1", kitchenTested: true,
    },
    eligibility: { status: "eligible", reasons: [] },
    ruleMark: null,
    ruleMarkRulesKey: RULES_KEY,
    ...overrides,
  };
}

describe("JA-005: lib/meals/swap-recipes", () => {
  it("builds slot-occasion catalog queries for meal slots only", () => {
    expect(swapRecipeQuery("meal-1", "08:00")).toEqual({ query: "breakfast", limit: 8 });
    expect(swapRecipeQuery("meal-3", "13:00")).toEqual({ query: "lunch", limit: 8 });
    expect(swapRecipeQuery("meal-4", "19:00")).toEqual({ query: "dinner", limit: 8 });
    expect(swapRecipeQuery("meal-1", "02:30")).toEqual({ query: "", limit: 8 });
    expect(swapRecipeQuery("post-refuel", "10:00")).toBeNull();
  });

  it("admits only published, eligible, server-cleared, complete-nutrition recipes in server order", () => {
    const first = recipe({ recipeId: "r1", revisionId: "v1", name: "Herb chicken bowl" });
    const second = recipe({ recipeId: "r2", revisionId: "v2", name: "Lentil soup" });
    const draft = recipe({ recipeId: "r3", revisionId: "v3", name: "Draft stew", publicationState: "draft" });
    const linkOnly = recipe({
      recipeId: "r4", revisionId: "v4", name: "Link salad",
      source: { ...first.source, rightsKind: "link_only" },
    });
    const unjudgedMark = recipe({ recipeId: "r5", revisionId: "v5", name: "Unjudged bowl", ruleMark: undefined });
    const unknownMacro = recipe({
      recipeId: "r6", revisionId: "v6", name: "Unknown fat bowl",
      nutritionPerServing: { ...first.nutritionPerServing, fat: n(null, "unknown") },
    });

    const admitted = admittedSwapRecipes({
      recipes: [second, draft, linkOnly, unjudgedMark, unknownMacro, first],
      responseJudgedKey: RULES_KEY,
      phoneRulesKey: RULES_KEY,
      stale: false,
      foods: {},
      target: { kcal: 600, protein: 40, carbs: 60, fat: 20 },
    });

    expect(admitted.rulesUnchecked).toBe(false);
    // Preserves the server's ranking order (second before first), no second ranking.
    expect(admitted.recipes.map((entry) => entry.recipe.recipeId)).toEqual(["r2", "r1"]);
    expect(admitted.excludedCount).toBe(4);
    expect(hasUsableRecipeNutrition(unknownMacro)).toBe(false);
  });

  it("fails closed on stale or unchecked responses", () => {
    const valid = recipe({ recipeId: "r1", revisionId: "v1", name: "Herb chicken bowl" });
    expect(admittedSwapRecipes({
      recipes: [valid], responseJudgedKey: RULES_KEY, phoneRulesKey: RULES_KEY, stale: true,
      foods: {}, target: { kcal: 500, protein: 35, carbs: 50, fat: 16 },
    })).toEqual({ recipes: [], rulesUnchecked: true, excludedCount: 1 });

    expect(admittedSwapRecipes({
      recipes: [valid], responseJudgedKey: "unjudged-recipe-rules", phoneRulesKey: RULES_KEY, stale: false,
      foods: {}, target: { kcal: 500, protein: 35, carbs: 50, fat: 16 },
    })).toEqual({ recipes: [], rulesUnchecked: true, excludedCount: 1 });
  });

  it("blocks local Avoid marks by name family and by ref id", () => {
    const item = recipe({ recipeId: "r1", revisionId: "v1", name: "Chicken bowl" });
    const avoidByName: Record<string, Food> = {
      a1: {
        id: "a1", name: "Chicken breast", role: "protein", unit: "g",
        perUnit: { protein: 31, carbs: 0, fat: 3.6 }, status: "avoid", updatedAt: "2026-12-13",
      },
    };
    expect(recipeAvoidedLocally(item, avoidByName)).toBe(true);

    const avoidByRef: Record<string, Food> = {
      a2: {
        id: "a2", name: "My poultry", role: "protein", unit: "g",
        perUnit: { protein: 31, carbs: 0, fat: 3.6 }, status: "avoid", updatedAt: "2026-12-13",
      },
    };
    const refs: FoodPrefRefCache = {
      a2: { userRefId: "ref-chicken", syncedAt: "2026-12-13", status: "avoid", note: null },
    };
    expect(recipeAvoidedLocally(item, avoidByRef)).toBe(false);
    const account = bindAccount("11111111-1111-4111-8111-111111111111");
    try {
      localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({ [account.userId]: refs }));
      expect(recipeAvoidedLocally(item, avoidByRef)).toBe(true);
    } finally { localStorage.clear(); unbindAccount(); }
  });

  it("scales display macros and ingredient lines to the slot's serving fraction", () => {
    const item = recipe({ recipeId: "r1", revisionId: "v1", name: "Herb chicken bowl" });
    const sized = sizedRecipeMacros(item, 750);
    expect(sized.servingFraction).toBe(1.5);
    expect(sized.macros).toEqual({ kcal: 750, protein: 52.5, carbs: 75, fat: 24 });
    const lines = scaledRecipeIngredients(item, 1.5);
    expect(lines).toEqual([{ seq: 1, name: "Chicken breast, cooked", quantity: 150, unit: "g", kcal: 375 }]);
  });

  it("explains why nothing fits and points to an existing destination", () => {
    expect(emptySwapGuidance({
      eatsCount: 0, isOpenWorld: false, recipesOn: false,
      rulesExcludedCount: 0, recipeExcludedCount: 0, recipeLimitations: [],
    }).nextStep).toEqual({ label: "Add foods", href: "/foods" });

    expect(emptySwapGuidance({
      eatsCount: 0, isOpenWorld: false, recipesOn: true,
      rulesExcludedCount: 0, recipeExcludedCount: 2,
      recipeLimitations: ["Some recipes conflict with your Avoid list or food rules."],
    })).toMatchObject({
      body: "Some recipes conflict with your Avoid list or food rules.",
      nextStep: { label: "Review food rules", href: "/settings" },
    });

    expect(emptySwapGuidance({
      eatsCount: 5, isOpenWorld: false, recipesOn: false,
      rulesExcludedCount: 3, recipeExcludedCount: 0, recipeLimitations: [],
    }).nextStep).toEqual({ label: "Review food rules", href: "/settings" });
  });
});

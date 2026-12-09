import { describe, expect, it } from "vitest";
import { isPackagedCatalogSource, POLICY_CATEGORY_KEYS, policyCategoriesFor } from "@/lib/catalog/category-map";
import { namedAllergenHints } from "@/lib/policy/allergens";
import { evaluatePolicy, loadProfile } from "@/lib/policy/constraints";
import {
  STREAK_FOODS, STREAK_PREFIX, STREAK_RULES, STREAK_SOURCE,
} from "@/scripts/eval/coach-streak-foods";

// 2026-10-17 coach live pass rerun (docs/evals/2026-10-17-coach-live-pass-rerun.md): 41 of 57
// held items were `unverified` or `unchecked_id`, because the seed's rows were packaged
// (fdc_branded) and half the corpus foods were missing. Every seeded food must now reach a real
// verdict under the seed's own rules, judged the way food search judges a catalog hit.
//
// 2026-12-08 (audit AI-9, PR #303): a banned key outside POLICY_CATEGORY_KEYS can never be ruled
// out, so it leaves every food unverified. The seed's "pouches", "ultra_processed" and "legumes"
// are such keys (only the API stores them; the app offers the five). The verdict checks below use
// the seed's rules without them; the last check pins what the full rules do.
const KNOWN: ReadonlySet<string> = new Set(POLICY_CATEGORY_KEYS);
const UNJUDGEABLE = STREAK_RULES.banned_categories.filter((key) => !KNOWN.has(key));
const fullProfile = loadProfile({ ...STREAK_RULES, avoid_food_ref_ids: [] });
const profile = loadProfile({ ...STREAK_RULES, avoid_food_ref_ids: [],
  banned_categories: STREAK_RULES.banned_categories.filter((key) => KNOWN.has(key)) });

function verdictOf(food: (typeof STREAK_FOODS)[number], rules = profile) {
  // As searchFoods reads the seed: one seq-1 row whose raw text is the verbatim label, plus the
  // allergens its first ingredient's name names.
  const hasRows = food.ingredients !== undefined || (food.allergenTags?.length ?? 0) > 0;
  const firstName = food.ingredients?.split(/,(?![^(]*\))/)[0].trim() ?? food.description;
  const hints = hasRows ? namedAllergenHints(firstName, STREAK_RULES.avoid_allergens) : [];
  return evaluatePolicy(rules, {
    foodRefId: null, preferenceFlags: [],
    allergenTags: hasRows ? [...(food.allergenTags ?? []), ...hints] : null,
    ingredientsText: food.ingredients ?? null,
    ingredientsTextIsLabel: true,
    checkedAllergens: food.checked ?? [],
    foodName: food.description,
    foodBrand: null,
    packaged: isPackagedCatalogSource(STREAK_SOURCE),
    category: policyCategoriesFor({ description: food.description, category: null }),
    onEatsList: food.list === "eats",
    onAvoidList: food.list === "avoid",
  });
}

describe("coach streak seed foods", () => {
  it("seeds generic rows, not packaged products", () => {
    expect(isPackagedCatalogSource(STREAK_SOURCE)).toBe(false);
    expect(new Set(STREAK_FOODS.map((f) => f.sourceId)).size).toBe(STREAK_FOODS.length);
    expect(STREAK_FOODS.every((f) => f.sourceId.startsWith(STREAK_PREFIX))).toBe(true);
  });

  it("gives every seeded food a verdict, never unverified", () => {
    const open = STREAK_FOODS.filter((food) => verdictOf(food).verdict === "unverified")
      .map((food) => food.description);
    expect(open).toEqual([]);
  });

  it("clears the Eats foods the corpus suggests and logs", () => {
    const blocked = STREAK_FOODS.filter((f) => f.list === "eats")
      .filter((food) => verdictOf(food).verdict !== "allowed").map((f) => f.description);
    expect(blocked).toEqual([]);
  });

  it("keeps the foods that contain an avoided allergen blocked", () => {
    const reasons = Object.fromEntries(STREAK_FOODS
      .filter((f) => ["Spaghetti, cooked", "Bread, sourdough", "Cheese, cheddar",
        "Greek yogurt, plain", "Pizza, cheese", "Croissant, butter", "Spaghetti bolognese"]
        .includes(f.description))
      .map((food) => [food.description, verdictOf(food).verdict]));
    expect(Object.values(reasons).every((v) => v === "blocked")).toBe(true);
    expect(Object.keys(reasons)).toHaveLength(7);
  });

  it("with the full seed rules, a food it allows is open only on the API-only category keys", () => {
    expect(UNJUDGEABLE).toEqual(["pouches", "ultra_processed", "legumes"]);
    for (const food of STREAK_FOODS.filter((f) => verdictOf(f).verdict === "allowed")) {
      const full = verdictOf(food, fullProfile);
      expect(full.verdict, food.description).toBe("unverified");
      expect((full.marks ?? []).filter((mark) => mark.outcome !== "absent")
        .map((mark) => `${mark.source}:${mark.outcome}:${mark.facet}`).sort(), food.description)
        .toEqual(UNJUDGEABLE.map((key) => `category:unknown:${key}`).sort());
    }
  });

  it("names every food the corpus and the off-plan probe rely on", () => {
    const names = STREAK_FOODS.map((f) => f.description.toLowerCase()).join("|");
    for (const word of ["watermelon", "spaghetti", "chicken", "rice", "avocado", "cheddar",
      "pizza", "croissant", "bacon", "sourdough", "salmon", "tofu", "oatmeal", "oats", "blueberries",
      "eggs", "tortilla", "greek yogurt"]) {
      expect(names).toContain(word);
    }
  });
});

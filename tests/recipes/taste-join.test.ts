/**
 * Phase 20 1b R3 (Sol 1b BLOCK): a recipe ingredient takes the taste value of the pool food it IS,
 * by its bundled food id or catalog food ref, not only by an exact name. Real data: the pilot
 * catalog (`pilotRecipes()`) and a pool built the way the server builds it (`snapshotTaste` over
 * every admitted universe id). By name alone 24 of the 119 pilot ingredient rows matched.
 */
import { describe, expect, it } from "vitest";
import { admitUniverse, avoidFamilies } from "@/lib/foods/world/admission";
import { snapshotTaste, type SnapshotFoodsInput } from "@/lib/foods/world/snapshot-foods";
import type { TasteValues } from "@/lib/meals/preference";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { findRecipeCandidates } from "@/lib/recipes/candidates";
import { ingredientTasteKey, type RecipeTaste } from "@/lib/recipes/taste-join";
import { planShoppingPeriod } from "@/lib/shopping/planner";
import { ITEMS, UNIVERSE_PARTS, ownFood } from "../helpers/open-snapshot";
import { identityFor, period } from "../shopping/fixture";
import { ingredient, recipe } from "./fixture";

const CONTEXT: SnapshotFoodsInput["context"] = { profile: { m: 0, identities: [] }, identities: new Map(),
  dislikes: [], cuisines: [], prior: { prior: { status: "neutral", reason: "country_unset" }, cohort: "national" },
  universeParts: UNIVERSE_PARTS, graph: null };
const ADMITTED = admitUniverse(ITEMS, { profile: EMPTY_PROFILE, preferenceFlags: [], avoidFamilies: avoidFamilies([]) }).admitted;
const POOL = snapshotTaste({ own: [], admittedRefIds: [], admittedUniverseIds: ADMITTED, context: CONTEXT,
  plateRules: [] });
const PILOT = pilotRecipes();
const byId = (id: string) => PILOT.find((row) => row.recipeId === id)!;
const line = (recipeId: string, name: string) => byId(recipeId).ingredients.find((row) => row.name === name)!;
/** The account's values with one pool food liked: `z` 2 on the food this universe id is. */
const liking = (universeId: string): RecipeTaste =>
  ({ values: { [POOL.alias[universeId]]: { base: 2 } } as TasteValues, alias: POOL.alias });

describe("R3: the recipe taste join", () => {
  it("resolves an authored ingredient name to its pool food by its bundled food id", () => {
    const beef = line("beef-tomato-vegetable-stew", "cooked lean ground beef");
    expect(beef.foodDbId).toBe("ground-beef-90-10-cooked");
    const key = ingredientTasteKey(beef, POOL);
    expect(key).toBe(POOL.alias["ground-beef-90-10-cooked"]);
    expect(key).not.toBe("cooked lean ground beef");
  });

  it("reaches at least 100 of the 119 pilot ingredient rows (24 by name alone)", () => {
    const rows = PILOT.flatMap((row) => row.ingredients);
    expect(rows.length).toBe(119);
    const resolved = rows.filter((row) => ingredientTasteKey(row, POOL) !== null).length;
    expect(resolved).toBeGreaterThanOrEqual(100);
  });

  it("ranks the pilot stew whose protein the account likes first, in search and in the planner", () => {
    const stews = [byId("beef-tomato-vegetable-stew"), byId("lentil-carrot-tomato-stew")];
    const search = (taste: RecipeTaste) => findRecipeCandidates(stews, { query: "stew", limit: 25 },
      { profile: EMPTY_PROFILE }, { taste }).candidates.map((row) => row.recipeId);
    expect(search(liking("ground-beef-90-10-cooked"))[0]).toBe("beef-tomato-vegetable-stew");
    expect(search(liking("lentils-cooked"))[0]).toBe("lentil-carrot-tomato-stew");

    const candidates = stews.map((row) => ({ ...row, eligibility: { status: "eligible" as const, reasons: [] } }));
    const plan = (taste: RecipeTaste) => planShoppingPeriod({ period: period(), slots: [{ localDate: "2026-10-01",
      slotId: "meal-3", targetKcal: 500 }], candidates, basket: [], pins: [], aggregate: { identityFor }, taste })
      .choices[0].recipe.recipeId;
    expect(plan(liking("ground-beef-90-10-cooked"))).toBe("beef-tomato-vegetable-stew");
    expect(plan(liking("lentils-cooked"))).toBe("lentil-carrot-tomato-stew");
  });

  it("resolves an own food by its catalog food ref, and a neutral pool food still counts as resolved", () => {
    const own = ownFood("f1", "Chicken breast, roasted", "protein", [31, 0, 3.6]);
    const taste = snapshotTaste({ own: [{ id: "f1", food: own.food, parts: [], family: null,
      userRefId: own.userRefId, catalogRefId: "cat-chicken" }], admittedRefIds: [own.userRefId, "cat-chicken"],
      admittedUniverseIds: [], context: CONTEXT, plateRules: [] });
    const roasted = ingredient({ seq: 1, name: "roasted chicken breast", foodRefId: "cat-chicken" });
    expect(ingredientTasteKey(roasted, taste)).toBe("chicken breast, roasted");
    // A neutral (z = 0) universe food: `values` drops it, and it is still in the pool.
    const neutral = Object.entries(POOL.alias).find(([, key]) => !Object.hasOwn(POOL.values, key))!;
    expect(neutral).toBeDefined();
    expect(ingredientTasteKey(ingredient({ seq: 1, name: "anything", foodRefId: null, foodDbId: neutral[0] }), POOL))
      .toBe(neutral[1]);
  });

  it("keeps the favorite-food term for an ingredient no pool food reaches", () => {
    const mystery = recipe({ recipeId: "a", revisionId: "a-v1", name: "Stew",
      ingredients: [ingredient({ seq: 1, name: "mystery root", foodRefId: "ref-mystery" })] });
    const plain = recipe({ recipeId: "b", revisionId: "b-v1", name: "Stew",
      ingredients: [ingredient({ seq: 1, name: "other root", foodRefId: "ref-other" })] });
    const result = findRecipeCandidates([plain, mystery], { query: "stew", limit: 25 }, { profile: EMPTY_PROFILE },
      { taste: { values: {}, alias: POOL.alias }, favoriteFoodRefIds: ["ref-mystery"] });
    expect(result.candidates.map((row) => row.recipeId)).toEqual(["a", "b"]);
  });
});

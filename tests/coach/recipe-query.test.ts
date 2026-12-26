import { describe, expect, it, vi } from "vitest";
import { makeExecutors, type ExecutorPorts } from "@/lib/coach/executors";
import { recipeSearchFromWish } from "@/lib/coach/recipe-query";
import { lookupTool } from "@/lib/coach/registry";
import { MEAL_WORDS } from "@/lib/meals/occasion-phrase";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { dishSearchTerms } from "@/lib/recipe-catalog/query";
import { findRecipeCandidates } from "@/lib/recipes/candidates";
import { occasionFit, recipeOccasions, wishOccasion } from "@/lib/recipes/occasion";
import { recipeLookup, recipeSummaries, RECIPE_LOOKUP_LIMIT, RECIPE_NAME_LIMIT } from "@/lib/server/coach-context";
import { recipe } from "../recipes/fixture";
import { db } from "./context-fixtures";

const search = (wish: string) => recipeSearchFromWish(wish).search;

describe("Coach recipe search filters", () => {
  it("extracts dish, time limit, cuisine, and no-cook/minimal effort", () => {
    expect(recipeSearchFromWish("Find me a chicken stew recipe under 30 minutes, no-cook", 5))
      .toEqual({ search: { query: "chicken stew", limit: 3, maxMinutes: 30, effort: "none" }, unsupportedExclusion: false });
    const full = search("can you please search for amazing stew recipes that I can eat for dinner");
    expect(full.query).toBe("stew");
    const found = findRecipeCandidates(pilotRecipes(), full, { profile: EMPTY_PROFILE }).candidates;
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((row) => row.name.toLowerCase().includes("stew"))).toBe(true);
    expect(search("Find an Italian stew for dinner under 30 minutes"))
      .toMatchObject({ query: "stew", cuisine: "italian", maxMinutes: 30 });
  });
  it.each([
    ["chicken stew without onions", true, undefined], ["chicken stew no onions", true, undefined],
    ["chicken stew with no onions", true, undefined], ["chicken stew but no onions", true, undefined],
    ["no-cook salad without onions", true, "none"], ["chicken stew no-cook", false, "none"],
    ["chicken stew without cooking", false, "none"], ["chicken stew without any cooking", false, "none"],
    ["a meal without needing to cook", false, "none"], ["dinner without having to cook", false, "none"],
    ["lunch with no cooking", false, "none"], ["dinner without much cooking", false, "minimal"],
  ] as const)("parses exclusion/effort for %s", (wish, unsupported, effort) => {
    const parsed = recipeSearchFromWish(wish);
    expect(parsed.unsupportedExclusion, wish).toBe(unsupported);
    if (effort) expect(parsed.search.effort, wish).toBe(effort);
    if (wish === "chicken stew without any cooking") expect(parsed.search.query).toBe("chicken stew");
  });
});

describe("meal words rank by occasion (Phase 17 O4)", () => {
  const recipes = pilotRecipes();
  const rank = (wish: string, limit = 3) => findRecipeCandidates(
    recipes, { ...search(wish), limit }, { profile: EMPTY_PROFILE },
  ).candidates;
  it.each([
    ["easy breakfast", { query: "easy", limit: 3, occasion: "breakfast" }], ["a quick snack", { occasion: "snack" }],
    ["salmon for tonight", { query: "salmon", occasion: "dinner" }],
    ["salmon at lunch", { query: "salmon", limit: 3, occasion: "lunch" }],
    ["salmon for a late dinner", { query: "salmon", limit: 3, occasion: "dinner" }],
    ["chicken for an early lunch", { query: "chicken", occasion: "lunch" }],
    ["eggs as a snack", { query: "eggs", occasion: "snack" }], ["eggs as a quick snack", { query: "eggs", occasion: "snack" }],
    ["something for brunch", { query: "something", occasion: "breakfast" }],
    ["for brunch", { query: "", limit: 3, occasion: "breakfast" }],
    ["breakfast burrito for dinner", { query: "breakfast burrito", limit: 3, occasion: "dinner" }],
    ["breakfast burrito", { query: "breakfast burrito", limit: 3, occasion: "breakfast" }],
    ["chicken for dinner tomorrow night", { query: "chicken", limit: 3, occasion: "dinner" }],
    ["dinnertime stew", { occasion: "dinner" }], ["breakfast for dinner", { query: "breakfast", occasion: "dinner" }],
  ])("parses occasion phrase for %s", (wish, expected) => expect(search(wish)).toMatchObject(expected));
  it("handles synonyms, fit scores, query stripping, ranking order, and dish meal words", () => {
    expect(search("chicken stew").occasion).toBeUndefined();
    expect([wishOccasion("brunch ideas"), wishOccasion("supper")]).toEqual(["breakfast", "dinner"]);
    expect([
      occasionFit({ dishTags: ["egg", "breakfast"] }, "breakfast"),
      occasionFit({ dishTags: ["steak", "lunch"] }, "dinner"),
      occasionFit({ dishTags: ["steak", "dinner"] }, "other"),
      occasionFit({ dishTags: ["stew"] }, "breakfast"),
      occasionFit({ dishTags: ["oats", "breakfast"] }, "dinner"),
    ]).toEqual([1, 0.5, 0.5, 0.25, 0]);
    expect(rank("chicken for dinner tomorrow night", 64).length).toBe(rank("chicken for dinner", 64).length);
    expect(rank("chicken for dinner", 64).length).toBeGreaterThan(0);
    expect(rank("dinnertime stew", 64).length).toBe(rank("stew", 64).length);
    expect(dishSearchTerms(search("easy breakfast").query)).toEqual(["easy"]);
    expect(MEAL_WORDS.length).toBeGreaterThan(0);
    const easyAll = rank("easy breakfast", 64);
    const easy = (r: { dishTags: readonly string[]; name: string }) => r.dishTags.includes("easy") || /easy/i.test(r.name);
    const tier = (r: { dishTags: readonly string[]; name: string }) =>
      (easy(r) ? 0 : 2) + (recipeOccasions(r).has("breakfast") ? 0 : 1);
    expect(easyAll.length).toBe(rank("", 64).length);
    expect(recipeOccasions(easyAll[0]).has("breakfast") && easy(easyAll[0])).toBe(true);
    const easyCount = easyAll.filter(easy).length;
    expect(easyAll.slice(0, easyCount).every(easy)).toBe(true);
    const tiers = easyAll.slice(0, easyCount).map(tier);
    expect(tiers).toEqual([...tiers].sort());
    for (const wish of ["breakfast", "breakfast for dinner"]) {
      const all = rank(wish, 64);
      expect(all.length).toBe(rank("", 64).length);
      expect(recipeOccasions(all[0]).has("breakfast")).toBe(true);
      expect(all.some((row) => recipeOccasions(row).has("dinner"))).toBe(true);
    }
    const bb = recipe({ recipeId: "bb", revisionId: "bb-v1", name: "Breakfast burrito", dishTags: ["burrito", "breakfast"] });
    const dbRow = recipe({ recipeId: "db", revisionId: "db-v1", name: "Dinner burrito", dishTags: ["burrito", "dinner"] });
    const s = { ...search("breakfast burrito for dinner"), limit: 5 };
    const both = findRecipeCandidates([dbRow, bb], s, { profile: EMPTY_PROFILE });
    expect([both.candidates.map((r) => r.name), both.exactMatch]).toEqual([["Breakfast burrito", "Dinner burrito"], true]);
    const only = findRecipeCandidates([dbRow], s, { profile: EMPTY_PROFILE });
    expect([only.candidates.map((r) => r.name), only.exactMatch]).toEqual([["Dinner burrito"], false]);
  });
});

describe("get_recipes", () => {
  const saved = (names: string[]) => db({ recipes: names.map((name, i) => ({ id: `r${i}`, name, servings: 2, rev: 1,
    recipe_revisions: [{ rev: 1, nutrients_per_serving: { energy_kcal: 100 + i }, recipe_items: [] }] })) });
  const many = (n: number) => Array.from({ length: n }, (_, i) => `Bowl ${String(i + 1).padStart(3, "0")}`);
  it("reaches every saved recipe: the first ones in full, the others by name, and any of them by a word", async () => {
    const client = saved([...many(45), "Crème brûlée", "Zucchini lasagna"]);
    const all = await recipeLookup(client, "u1");
    expect(all.recipes).toHaveLength(RECIPE_LOOKUP_LIMIT);
    expect(all.other_recipe_names).toEqual(["Bowl 041", "Bowl 042", "Bowl 043", "Bowl 044", "Bowl 045", "Crème brûlée", "Zucchini lasagna"]);
    expect(await recipeLookup(client, "u1", "lasagna zucchini")).toMatchObject({ recipes: [{ name: "Zucchini lasagna", perServing: { kcal: 146 } }] });
    expect((await recipeLookup(client, "u1", "creme brulee")).recipes.map((r) => r.name)).toEqual(["Crème brûlée"]);
  });
  it("gives the names when the words fit none, so a saved recipe is never called missing", async () => {
    const client = saved(["BLT", "Mom’s chili", "Pancakes"]);
    expect((await recipeLookup(client, "u1", "moms chili")).recipes.map((r) => r.name)).toEqual(["Mom’s chili"]);
    expect((await recipeLookup(client, "u1", "mom's chili")).recipes.map((r) => r.name)).toEqual(["Mom’s chili"]);
    expect(await recipeLookup(client, "u1", "the BLT recipe")).toEqual({
      recipes: [], note: expect.stringContaining("other_recipe_names"), other_recipe_names: ["BLT", "Mom’s chili", "Pancakes"] });
    expect(await recipeLookup(saved([]), "u1", "BLT")).toEqual({ recipes: [] });
  });
  it("says how many names it leaves out", async () => {
    const all = await recipeLookup(saved(many(RECIPE_LOOKUP_LIMIT + RECIPE_NAME_LIMIT + 3)), "u1");
    expect([all.other_recipe_names?.length, all.names_left_out]).toEqual([RECIPE_NAME_LIMIT, 3]);
  });
  it("passes the word from the model's call on to the read", async () => {
    const recipes = vi.fn(async () => ({ recipes: [] }));
    const { get_recipes } = makeExecutors({ recipes } as unknown as ExecutorPorts);
    await get_recipes("u1", lookupTool("get_recipes")!.input.parse({ query: "lasagna" })); await get_recipes("u1", {});
    expect(recipes.mock.calls).toEqual([["u1", "lasagna"], ["u1", undefined]]);
  });
});

describe("recipe summaries and partial nutrition", () => {
  it.each([
    ["r3", "Edited stew", 3, 1, { energy_kcal: 300, coverage: 1 }, { coverage: 0, nutritionComplete: false }],
    ["r2", "Half-known stew", 1, 1, { energy_kcal: 50, coverage: 0.5 },
      { perServing: { kcal: 50 }, coverage: 0.5, nutritionComplete: false }],
  ])("reports partial/missing current revision nutrition for %s", async (id, name, rev, rowRev, nutrients, expected) => {
    const client = db({ recipes: [{ id, name, servings: 2, rev,
      recipe_revisions: [{ rev: rowRev, nutrients_per_serving: nutrients, recipe_items: [] }] }] });
    expect((await recipeSummaries(client, "u1")).recipes[0]).toMatchObject(expected);
  });
});

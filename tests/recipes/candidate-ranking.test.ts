/** Recipe search ranking: Coach wishes, favorites, taste values, dish words monotonicity, and taste join. */
import { describe, expect, it } from "vitest";
import { recipeSearchFromWish } from "@/lib/coach/recipe-query";
import { admitUniverse, avoidFamilies } from "@/lib/foods/world/admission";
import { snapshotTaste, type SnapshotFoodsInput } from "@/lib/foods/world/snapshot-foods";
import type { TasteValues } from "@/lib/meals/preference";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import type { CatalogRecipe, RecipeCandidate, RecipeSearch } from "@/lib/recipe-catalog/types";
import { findRecipeCandidates } from "@/lib/recipes/candidates";
import { recipeOccasions } from "@/lib/recipes/occasion";
import { ingredientTasteKey, type RecipeTaste } from "@/lib/recipes/taste-join";
import { planShoppingPeriod } from "@/lib/shopping/planner";
import { ITEMS, UNIVERSE_PARTS, ownFood } from "../helpers/open-snapshot";
import { identityFor, period } from "../shopping/fixture";
import { ingredient, recipe } from "./fixture";

const PILOT = pilotRecipes();
const run = (s: RecipeSearch) => findRecipeCandidates(PILOT, { ...s, limit: 64 }, { profile: EMPTY_PROFILE });
const revIds = (rows: readonly RecipeCandidate[]) => rows.map((r) => r.revisionId).sort();
const carries = (row: RecipeCandidate, w: string) =>
  new RegExp(w, "i").test([row.name, ...row.dishTags, ...row.ingredients.map((i) => i.name)].join(" "));
const ALL = revIds(run({ query: "" }).candidates);
const rank = (pool: CatalogRecipe[], s: RecipeSearch, ctx?: Parameters<typeof findRecipeCandidates>[2],
  opts?: Parameters<typeof findRecipeCandidates>[3]) =>
  findRecipeCandidates(pool, s, ctx ?? { profile: EMPTY_PROFILE }, opts).candidates.map((r) => r.recipeId);
const mk = (id: string, name: string, ingName: string, foodRefId?: string) => recipe({ recipeId: id, revisionId: `${id}-v1`,
  name, ingredients: [ingredient({ seq: 1, name: ingName, ...(foodRefId ? { foodRefId } : {}) })] });
const rng = (seed: number) => {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};

describe("candidate search, favorites, taste term, and R3 taste join", () => {
  it("extracts wishes, bounds pools, retains late matches, isolates seqs, and applies favorites/taste", () => {
    const wish = "can you please search for amazing stew recipes that I can eat for dinner";
    const parsed = recipeSearchFromWish(wish);
    const soup = recipe({ recipeId: "soup", revisionId: "soup-v1", name: "Tomato soup", dishTags: ["soup"], totalMinutes: 10 });
    expect([parsed.search.query, parsed.unsupportedExclusion, rank([recipe(), soup], parsed.search),
      recipeSearchFromWish(`${wish} without onions`).unsupportedExclusion]).toEqual(["stew", false, ["stew", "soup"], true]);
    const five = Array.from({ length: 5 }, (_, i) => recipe({ recipeId: `stew-${i}`, revisionId: `stew-${i}-v1`, name: `Stew ${i}` }));
    expect([rank(five, { query: "stew" }).length, rank(five, { query: "stew", limit: 25 }).length]).toEqual([3, 5]);
    const blocked = Array.from({ length: 25 }, (_, i) => recipe({ recipeId: `a-${i}`, revisionId: `a-${i}-v1`,
      name: `A dish ${i}`, ingredients: [recipe().ingredients[0], { ...recipe().ingredients[1], foodRefId: "avoid-me" }] }));
    expect(rank([...blocked, recipe({ recipeId: "z-feasible", revisionId: "z-feasible-v1", name: "Z feasible dish" })],
      { query: "", limit: 64 }, { profile: EMPTY_PROFILE, explicitAvoidFoodRefIds: ["avoid-me"] })).toEqual(["z-feasible"]);
    const res = findRecipeCandidates([recipe(), soup], { query: "stew", cuisine: "Mediterranean", maxMinutes: 45 },
      { profile: EMPTY_PROFILE }, { favoriteRecipeIds: ["soup"] });
    const av = findRecipeCandidates([recipe()], { query: "stew" }, { profile: EMPTY_PROFILE, explicitAvoidFoodRefIds: ["beans"] },
      { favoriteRecipeIds: ["stew"] });
    expect([res.candidates.map((r) => r.recipeId), res.exactMatch, rank([recipe()], { query: "stew", maxMinutes: 20 }),
      av.candidates.length, /Avoid/.test(av.noResultReasons[0])]).toEqual([["stew", "soup"], true, [], 0, true]);
    expect(rank([recipe({ recipeId: "a", revisionId: "a-v1" }), recipe({ recipeId: "b", revisionId: "b-v1" })], { query: "stew" },
      (r) => ({ profile: { ...EMPTY_PROFILE, banned_categories: ["simple_sugars"] },
        evidenceBySeq: { 1: { category: r.recipeId === "a" ? ["simple_sugars"] : [] }, 2: { category: [] } } }))).toEqual(["b"]);

    const plain = recipe({ recipeId: "chili-plain", revisionId: "chili-plain-v1", name: "Chili",
      ingredients: [ingredient({ seq: 1, name: "ground beef", foodRefId: "ground-beef" }),
        ingredient({ seq: 2, name: "beans", foodRefId: "beans" })] });
    const fav = recipe({ recipeId: "chili-favored", revisionId: "chili-favored-v1", name: "Chili",
      ingredients: [ingredient({ seq: 1, name: "ground turkey", foodRefId: "ground-turkey" }),
        ingredient({ seq: 2, name: "beans", foodRefId: "beans" })] });
    const other = mk("chili-other", "Chili", "ground turkey", "ground-turkey");
    const taste: RecipeTaste = { values: { "ground turkey": { base: 1.5 }, "ground beef": { base: -0.5 } } as TasteValues, alias: {} };
    expect([rank([plain, fav], { query: "chili", limit: 25 }, undefined, { favoriteFoodRefIds: ["ground-turkey"] }),
      rank([plain, other], { query: "chili", limit: 25 }, undefined, { favoriteFoodRefIds: [] }),
      rank([mk("chili-beef", "Chili", "ground beef"), mk("chili-turkey", "Chili", "ground turkey")],
        { query: "chili", limit: 25 }, undefined, { taste, favoriteFoodRefIds: ["ground-beef"] }),
      rank([mk("liked", "Soup", "carrot"), mk("other", "Soup", "carrot")], { query: "soup", limit: 25 }, undefined,
        { taste: { values: { carrot: { base: 0 } } as TasteValues, alias: {} }, favoriteRecipeIds: ["liked"] })])
      .toEqual([["chili-favored", "chili-plain"], ["chili-other", "chili-plain"],
        ["chili-turkey", "chili-beef"], ["liked", "other"]]);
  });

  it("joins pilot foods by bundled id/catalog ref, covers >=100/119, ranks liked stews, and keeps favorite fallback", () => {
    const ctx: SnapshotFoodsInput["context"] = { profile: { m: 0, identities: [] }, identities: new Map(), dislikes: [],
      cuisines: [], prior: { prior: { status: "neutral", reason: "country_unset" }, cohort: "national" },
      universeParts: UNIVERSE_PARTS, graph: null };
    const pool = snapshotTaste({ own: [], admittedRefIds: [], admittedUniverseIds: admitUniverse(ITEMS,
      { profile: EMPTY_PROFILE, preferenceFlags: [], avoidFamilies: avoidFamilies([]) }).admitted, context: ctx, plateRules: [] });
    const byId = (id: string) => PILOT.find((r) => r.recipeId === id)!;
    const like = (u: string): RecipeTaste => ({ values: { [pool.alias[u]]: { base: 2 } } as TasteValues, alias: pool.alias });
    const beef = byId("beef-tomato-vegetable-stew").ingredients.find((r) => r.name === "cooked lean ground beef")!;
    const rows = PILOT.flatMap((r) => r.ingredients);
    expect([beef.foodDbId, ingredientTasteKey(beef, pool), ingredientTasteKey(beef, pool) !== "cooked lean ground beef",
      rows.length, rows.filter((r) => ingredientTasteKey(r, pool) !== null).length >= 100])
      .toEqual(["ground-beef-90-10-cooked", pool.alias["ground-beef-90-10-cooked"], true, 119, true]);

    const stews = [byId("beef-tomato-vegetable-stew"), byId("lentil-carrot-tomato-stew")];
    const plan = (t: RecipeTaste) => planShoppingPeriod({ period: period(),
      slots: [{ localDate: "2026-10-01", slotId: "meal-3", targetKcal: 500 }],
      candidates: stews.map((r) => ({ ...r, eligibility: { status: "eligible" as const, reasons: [] } })),
      basket: [], pins: [], aggregate: { identityFor }, taste: t }).choices[0].recipe.recipeId;
    expect([rank(stews, { query: "stew", limit: 25 }, undefined, { taste: like("ground-beef-90-10-cooked") })[0],
      rank(stews, { query: "stew", limit: 25 }, undefined, { taste: like("lentils-cooked") })[0],
      plan(like("ground-beef-90-10-cooked")), plan(like("lentils-cooked"))])
      .toEqual(["beef-tomato-vegetable-stew", "lentil-carrot-tomato-stew", "beef-tomato-vegetable-stew",
        "lentil-carrot-tomato-stew"]);
    const own = ownFood("f1", "Chicken breast, roasted", "protein", [31, 0, 3.6]);
    const ownT = snapshotTaste({ own: [{ id: "f1", food: own.food, parts: [], family: null,
      userRefId: own.userRefId, catalogRefId: "cat-chicken" }], admittedRefIds: [own.userRefId, "cat-chicken"],
    admittedUniverseIds: [], context: ctx, plateRules: [] });
    const neutral = Object.entries(pool.alias).find(([, key]) => !Object.hasOwn(pool.values, key))!;
    expect([ingredientTasteKey(ingredient({ seq: 1, name: "roasted chicken breast", foodRefId: "cat-chicken" }), ownT),
      ingredientTasteKey(ingredient({ seq: 1, name: "anything", foodRefId: null, foodDbId: neutral[0] }), pool),
      rank([mk("b", "Stew", "other root", "ref-other"), mk("a", "Stew", "mystery root", "ref-mystery")],
        { query: "stew", limit: 25 }, undefined, { taste: { values: {}, alias: pool.alias }, favoriteFoodRefIds: ["ref-mystery"] })])
      .toEqual(["chicken breast, roasted", neutral[1], ["a", "b"]]);
  });
});

describe("query words rank, never filter", () => {
  const next = rng(20261005); const L = "abcdefghijklmnopqrstuvwxyz";
  const words = ["at", "7pm", "after", "work", "quick", "easy", "roast", "salmon", "pork", "and", "with", "beef",
    "red", "tonight", "19:30", "no-cook", ...Array.from({ length: 60 }, () =>
      Array.from({ length: 2 + Math.floor(next() * 8) }, () => L[Math.floor(next() * L.length)]).join(""))];
  it("keeps full set for dish/errand words while explicit filters still remove rows", () => {
    const chx = PILOT.filter((r) => carries(r as RecipeCandidate, "chicken"));
    const roast = run({ query: "roast chicken" }); const sal = run({ query: "salmon" });
    const nSal = sal.candidates.filter((r) => carries(r, "salmon")).length;
    const wish = (w: string) => run(recipeSearchFromWish(w).search).candidates;
    expect([chx.length > 0, revIds(roast.candidates),
      roast.candidates.slice(0, chx.length).every((r) => carries(r, "chicken") || carries(r, "roast")),
      nSal > 0, sal.candidates.slice(0, nSal).every((r) => carries(r, "salmon")), sal.exactMatch,
      run({ query: "pork" }).exactMatch, run({ query: "" }).exactMatch, revIds(run({ query: "pork" }).candidates),
      carries(wish("chicken for dinner at 7pm")[0], "chicken") && recipeOccasions(wish("chicken for dinner at 7pm")[0]).has("dinner"),
      run({ query: "", maxMinutes: 5 }).candidates.length < ALL.length,
      run({ query: "", effort: "none" }).candidates.every((r) => r.effort === "none")])
      .toEqual([true, ALL, true, true, true, true, false, true, ALL, true, true, true]);
    for (const row of chx) expect(roast.candidates.map((c) => c.revisionId)).toContain(row.revisionId);
    for (const w of ["chicken for dinner at 7pm", "chicken after work", "chicken for dinner tonight around 7"]) {
      expect(revIds(wish(w)), w).toEqual(revIds(wish("chicken")));
    }
  });
  it.each(["chicken", "salmon", "stew", "", "rice bowls", "egg", "roast chicken"])("never shrinks %s", (base) => {
    const expected = revIds(run({ query: base }).candidates);
    for (const word of words) {
      expect(revIds(run({ query: `${base} ${word}` }).candidates), `"${base}" + "${word}"`).toEqual(expected);
      expect(revIds(run({ query: `${word} ${base}` }).candidates), `"${word}" + "${base}"`).toEqual(expected);
    }
  });
});

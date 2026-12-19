/** Pure recipe math/rules: adaptation, eligibility, nutrients, energy rule (W004), and pilot domain. */
import { expect, it } from "vitest";
import { itemKcal } from "@/lib/nutrients/energy";
import type { NutrientCode } from "@/lib/nutrients/codes";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { adaptRecipeServing, recipeServingFit, suggestedServingFraction } from "@/lib/recipes/adapt";
import { findRecipeCandidates } from "@/lib/recipes/candidates";
import { recipeEligibility } from "@/lib/recipes/eligibility";
import { computeRecipeNutrients, recipeInputGrams, recipeNutritionStatus, servingGrams,
  type Per100gByRef, type RecipeItemInput } from "@/lib/recipes/nutrients";
import { aggregateShopping, identityKey } from "@/lib/shopping/aggregate";
import { ENERGY_RULE_CASES, MEASURED_MACROS } from "@/tests/fixtures/energy-rule-cases";
import { identityFor, period } from "../shopping/fixture";
import { known, unknownN } from "./_support";
import { ingredient, recipe } from "./fixture";

it("adapts servings, checks protein fit (S3), and enforces eligibility rules (R6)", () => {
  const ad = adaptRecipeServing(recipe(), 1.5, { retainedFractionBySeq: { 1: 1, 2: 1 } });
  expect([ad.lines.map((l) => l.grams), ad.lines.map((l) => l.quantity), ad.exactFitAvailable, ad.nutrition.kcal])
    .toEqual([[75, 75], [75, 75], true, expect.objectContaining({ value: 150, status: "known" })]);
  const unk = adaptRecipeServing(recipe({ ingredients: [ingredient({ seq: 1, name: "braise",
    nutrition: { kcal: known(100, 99) } })] }), 1, { retainedFractionBySeq: {} });
  expect([unk.exactFitAvailable, unk.nutrition.kcal.value, unk.issues.some((i) => i.code === "retention_unknown")])
    .toEqual([false, null, true]);
  expect(() => adaptRecipeServing(recipe(), 3, { retainedFractionBySeq: { 1: 1, 2: 1 } })).toThrow(RangeError);
  const dish = recipe({ yieldGrams: 30, ingredients: [ingredient({ seq: 1, name: "marinade",
    nutrition: { kcal: known(200), protein: known(0), carbs: known(40), fat: known(0) } })] });
  const ret = adaptRecipeServing(dish, 1, { retainedFractionBySeq: { 1: 1 } });
  expect([adaptRecipeServing(dish, 1, { retainedFractionBySeq: { 1: 0.25 } }).nutrition.kcal.value,
    ret.nutrition.kcal.value, ret.lines[0].grams]).toEqual([25, 100, 50]);

  const lean = recipe({ nutritionPerServing: { kcal: known(500), protein: known(40) } });
  const poor = recipe({ nutritionPerServing: { kcal: known(500), protein: known(10) } });
  expect([suggestedServingFraction(lean, 500), suggestedServingFraction(poor, 250), suggestedServingFraction(poor, 5000)])
    .toEqual([1, 0.5, 2]);
  const score = (r: typeof lean, f: number, p: number) => { const x = recipeServingFit(r, f, 500, p); return x.kcalFit * x.proteinFit; };
  for (const f of [0.5, 0.9, 1.05, 1.1, 1.15, 1.5, 2]) {
    expect(score(lean, f, 46)).toBeLessThan(score(lean, 1, 46));
    expect(score(poor, f, 40)).toBeLessThanOrEqual(score(poor, 1, 40));
  }
  const short = recipeServingFit(poor, 1, 500, 40);
  const uFit = recipe({ nutritionPerServing: { kcal: known(500), protein: unknownN(null) } });
  expect([recipeServingFit(lean, 1, 500, 40), short.kcalFit, short.proteinGapGrams, short.proteinFit < 0.01,
    recipeServingFit(lean, 1, 500, 41).proteinFit, recipeServingFit(uFit, 1, 500, 40),
    recipeServingFit(uFit, 1, 500, null).proteinFit]).toEqual([
    { kcalFit: 1, proteinFit: 1, proteinGapGrams: 0 }, 1, -30, true, 1,
    { kcalFit: 1, proteinFit: 0, proteinGapGrams: null }, 1]);

  const dairy = { ...EMPTY_PROFILE, avoid_allergens: ["dairy"] };
  expect(recipeEligibility(recipe(), { profile: EMPTY_PROFILE })).toEqual({ status: "eligible", reasons: [] });
  const av = recipeEligibility(recipe(), { profile: EMPTY_PROFILE, explicitAvoidFoodRefIds: ["salt"] });
  expect([av.status, av.reasons]).toEqual(["blocked", [expect.objectContaining({ code: "avoid_list", ingredientSeq: 2 })]]);
  const pUnk = recipeEligibility(recipe(), { profile: dairy });
  expect([pUnk.status, pUnk.reasons.some((e) => e.code === "policy_unknown")]).toEqual(["unknown", true]);
  // "bean mix" stays a blend outside whole-foods clearance so bare "absent" stays unknown.
  const blend = recipe({ ingredients: [ingredient({ seq: 1, name: "bean mix", allergenEvidence: { dairy: "absent" } })] });
  expect([recipeEligibility(blend, { profile: dairy }).status, recipeEligibility(blend, { profile: dairy,
    evidenceBySeq: { 1: { allergenEvidence: { dairy: { level: "not_listed", labelComplete: true } } } } }).status])
    .toEqual(["unknown", "eligible"]);
  const withdrawn = recipe({ publicationState: "withdrawn", withdrawalReason: "rights",
    ingredients: [ingredient({ seq: 1, name: "milk", allergenEvidence: { dairy: "present" } })] });
  const wb = recipeEligibility(withdrawn, { profile: dairy });
  expect([wb.status, wb.reasons.some((e) => e.code === "policy_block"), withdrawn.ingredients.length])
    .toEqual(["blocked", true, 1]);
  const milk = recipe({ ingredients: [ingredient({ seq: 1, name: "milk", allergenEvidence: { dairy: "present" } }),
    ingredient({ seq: 2, name: "salt" })] });
  expect([recipeEligibility(milk, { profile: dairy, evidenceBySeq: { 1: { allergenEvidence: {
    dairy: { level: "not_listed", labelComplete: true } }, allergenTags: [] } } }).status,
    recipeEligibility(milk, { profile: EMPTY_PROFILE }).status,
    recipeEligibility(milk, { profile: dairy }).reasons.some((e) => e.code === "policy_block" && e.ingredientSeq === 1)])
    .toEqual(["blocked", "eligible", true]);
  const trio = recipe({ ingredients: [ingredient({ seq: 1, name: "milk", allergenEvidence: { dairy: "present" } }),
    ingredient({ seq: 2, name: "wheat bread", allergenEvidence: { gluten: "present" } }), ingredient({ seq: 3, name: "apple" })] });
  const multi = recipeEligibility(trio, { profile: { ...EMPTY_PROFILE, avoid_allergens: ["dairy", "gluten"] },
    explicitAvoidFoodRefIds: ["apple"] });
  expect([multi.status, [...new Set(multi.reasons.map((e) => e.ingredientSeq))].sort(), trio.ingredients.length])
    .toEqual(["blocked", [1, 2, 3], 3]);
});

it("computes nutrients/completeness (#21), one energy rule (W004), and pilot domain invariants", () => {
  const rice: RecipeItemInput = { seq: 1, foodRefId: "rice", qty: 1, unit: "g", grams: 400, state: "cooked" };
  const chx: RecipeItemInput = { seq: 2, foodRefId: "chx", qty: 1, unit: "g", grams: 200, state: "cooked" };
  const p100 = { rice: { energy_kcal: 130, protein: 2.7, carbohydrate: 28, fat_total: 0.3, fiber_total: 0.4 },
    chx: { energy_kcal: 165, protein: 31, carbohydrate: 0, fat_total: 3.6, fiber_total: null } } as unknown as Per100gByRef;
  expect([recipeInputGrams([rice, chx]), servingGrams(600, 4), servingGrams(600, 4, 520)]).toEqual([600, 150, 130]);
  expect(() => servingGrams(600, 0)).toThrow(RangeError);
  const full = computeRecipeNutrients([rice, chx], p100, 4);
  expect([full.perServing.energy_kcal, full.perServing.protein, full.perServing.fiber_total, full.coverage,
    full.nutritionComplete, computeRecipeNutrients([rice, chx], p100, 4, 520).perServing,
    computeRecipeNutrients([rice, chx], { rice: { iron: null }, chx: { iron: null } } as unknown as Per100gByRef, 4)
      .perServing.iron]).toEqual([212.5, 18.2, 0.4, 0.5, false, full.perServing, null]);
  expect([computeRecipeNutrients([rice], p100, 2), computeRecipeNutrients([], p100, 2)]).toEqual([
    expect.objectContaining({ coverage: 1, nutritionComplete: true }), { perServing: {}, coverage: 0, nutritionComplete: false }]);
  const probe = computeRecipeNutrients([{ ...rice, foodRefId: "a", grams: 100 }, { ...chx, foodRefId: "b", grams: 100 }],
    { a: { energy_kcal: 100, protein: 1, carbohydrate: 1, fat_total: 1, fiber_total: 1 }, b: {} } as unknown as Per100gByRef, 1);
  expect([probe.perServing.energy_kcal, probe.coverage, probe.nutritionComplete]).toEqual([100, 0.5, false]);
  for (const [i, o] of [[{ energy_kcal: 50, coverage: 0.5 }, { coverage: 0.5, nutritionComplete: false }],
    [{ coverage: 1 }, { coverage: 1, nutritionComplete: true }], [{ coverage: "1.0000" }, { coverage: 1, nutritionComplete: true }],
    [{ energy_kcal: 200 }, { coverage: 0, nutritionComplete: false }],
    [{ coverage: "x" }, { coverage: 0, nutritionComplete: false }], [null, { coverage: 0, nutritionComplete: false }]] as const) {
    expect(recipeNutritionStatus(i)).toEqual(o);
  }

  const eIt = (seq: number, foodRefId: string): RecipeItemInput => ({ seq, foodRefId, qty: 100, unit: "g", grams: 100, state: "raw" });
  const snap = (s: Record<string, { amount: unknown }>) => ({ ...MEASURED_MACROS,
    ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.amount])) }) as Record<NutrientCode, number | null>;
  const r1 = computeRecipeNutrients([eIt(1, "a"), eIt(2, "b")],
    { a: snap({ energy_kcal: { amount: 100 } }), b: snap({ energy_kcal_calc: { amount: 80 } }) }, 1);
  const r2 = computeRecipeNutrients([eIt(1, "a"), eIt(2, "b")],
    { a: snap({ energy_kcal: { amount: 100 }, energy_kcal_calc: { amount: 95 } }),
      b: snap({ energy_kcal: { amount: null }, energy_kcal_calc: { amount: 80 } }) }, 2);
  expect([r1.perServing.energy_kcal, r1.coverage, r1.nutritionComplete, r2.perServing.energy_kcal,
    "energy_kcal_calc" in r2.perServing, itemKcal({ energy_kcal: { amount: r2.perServing.energy_kcal } })])
    .toEqual([180, 1, true, 90, false, 90]);
  for (const { snapshot, kcal } of ENERGY_RULE_CASES) {
    const res = computeRecipeNutrients([eIt(1, "x")], { x: snap(snapshot) }, 1);
    expect([res.perServing.energy_kcal ?? null, res.coverage]).toEqual([itemKcal(snapshot), kcal === null ? 0 : 1]);
    expect(res.perServing.energy_kcal ?? null).toBe(kcal);
  }
  const all = computeRecipeNutrients(ENERGY_RULE_CASES.map((_, i) => eIt(i + 1, `r${i}`)),
    Object.fromEntries(ENERGY_RULE_CASES.map((c, i) => [`r${i}`, snap(c.snapshot)])), 2);
  const vals = ENERGY_RULE_CASES.map((c) => itemKcal(c.snapshot)).filter((k): k is number => k !== null);
  expect([all.perServing.energy_kcal, all.coverage]).toEqual([
    vals.reduce((a, b) => a + b, 0) / 2, Math.round((vals.length / ENERGY_RULE_CASES.length) * 10_000) / 10_000]);

  const pilot = pilotRecipes(); const stew = pilot.find((r) => r.recipeId === "beef-tomato-vegetable-stew")!;
  const found = findRecipeCandidates(pilot, { query: "beef stew" }, { profile: EMPTY_PROFILE });
  expect([found.candidates.map((r) => r.recipeId).includes(stew.recipeId),
    found.candidates[0].ingredients.every((l) => l.foodRefId === null && l.catalogFoodRevisionId === null && !!l.foodDbId)])
    .toEqual([true, true]);
  expect(recipeEligibility(stew, { profile: EMPTY_PROFILE, explicitAvoidFoodDbIds: ["carrot-raw"] }).reasons)
    .toContainEqual(expect.objectContaining({ code: "avoid_list", ingredientSeq: 3 }));
  expect(recipeEligibility(stew, { profile: EMPTY_PROFILE, explicitAvoidNames: ["Carrots, raw"] }).reasons)
    .toContainEqual(expect.objectContaining({ code: "avoid_list", ingredientSeq: 3 }));
  expect(recipeEligibility(stew, { profile: EMPTY_PROFILE, explicitAvoidNames: ["carrot cake"] }).status).toBe("eligible");
  const dF = findRecipeCandidates([stew], { query: "stew" }, { profile: { ...EMPTY_PROFILE, avoid_allergens: ["dairy"] } });
  expect([dF.candidates.length, dF.excluded[0].eligibility.status,
    dF.excluded[0].eligibility.reasons.some((r) => r.code === "policy_unknown")]).toEqual([0, "unknown", true]);
  const shop = aggregateShopping(period(), [{ recipe: stew, localDate: "2026-10-01", slotId: "dinner",
    batchId: "batch-1", servingsConsumed: 4 }], { identityFor });
  const need = (id: string) => shop.lines.find((l) => l.identity?.foodDbId === id)?.needGrams;
  expect([new Set(shop.lines.map((l) => identityKey(l.identity!))).size, need("water"), need("carrot-raw"),
    need("onion-raw"), need("ground-beef-90-10-cooked")]).toEqual([stew.ingredients.length - 1, undefined, 250, 180, null]);
  const [half, sFull, dbl] = [0.5, 1, 2].map((f) => adaptRecipeServing(stew, f, { retainedFractionBySeq: {} }));
  expect([sFull.approximateFitAvailable, sFull.exactFitAvailable, sFull.nutrition.kcal.status,
    sFull.nutrition.kcal.value! > 0, half.lines.map((l) => l.grams), sFull.lines[0].nutritionEvidence?.kcal.sourceKey])
    .toEqual([true, false, "estimated", true, sFull.lines.map((l) => l.grams! / 2), `food-db:${stew.ingredients[0].foodDbId}`]);
  expect([half.nutrition.kcal.value, dbl.nutrition.kcal.value])
    .toEqual([expect.closeTo(sFull.nutrition.kcal.value! / 2, 3), expect.closeTo(sFull.nutrition.kcal.value! * 2, 3)]);
  expect(() => adaptRecipeServing(stew, 2.1, { retainedFractionBySeq: {} })).toThrow(RangeError);
  const miss = adaptRecipeServing({ ...stew, ingredients: stew.ingredients.map((l, i) => i ? l
    : { ...l, nutrition: { ...l.nutrition, protein: unknownN(null) } }) }, 1, { retainedFractionBySeq: {} });
  expect([miss.nutrition.protein, miss.approximateFitAvailable]).toEqual([unknownN(null), false]);
  expect(recipeEligibility({ ...stew, ingredients: stew.ingredients.map((l, i) => i ? l
    : { ...l, foodDbId: "no-such-food" }) }, { profile: EMPTY_PROFILE }).reasons)
    .toContainEqual(expect.objectContaining({ code: "unknown_identity", ingredientSeq: 1 }));
});

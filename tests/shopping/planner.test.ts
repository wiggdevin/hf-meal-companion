// Whole-period planner, taste term, schedule coverage, aggregation, and W024 crash/rounding regressions.
import { describe, expect, it } from "vitest";
import type { TasteValues } from "@/lib/meals/preference";
import type { RecipeTaste } from "@/lib/recipes/taste-join";
import { aggregateShopping, identityKey, type AggregateOptions, type RecipeUse } from "@/lib/shopping/aggregate";
import {
  confirmFallbacks, describeFallbacks, parseCoverage, placeCoverage, scheduleMealCount, slotClocksFor,
  type CoverageLabel, type PlanSchedule,
} from "@/lib/shopping/coverage";
import { periodWindows } from "@/lib/shopping/planner";
import type { IngredientIdentity, ShoppingPeriod } from "@/lib/shopping/types";
import { ingredient, recipe } from "../recipes/fixture";
import { bowlRecipe, eligible, known, oatsRecipe, pantryRow, planWith, shopLine } from "./_s2_plan";
import { identity, identityFor, period } from "./fixture";

const used = (localDate: string, slotId: string, batchId: string | null): RecipeUse => ({
  recipe: recipe(), localDate, slotId, batchId, servingsConsumed: 1,
});
const agg = (uses: RecipeUse[], over: Partial<AggregateOptions> = {}, p: ShoppingPeriod = period()) =>
  aggregateShopping(p, uses, { identityFor, ...over });
const singleUse = (purchaseGrams: number) => [{ recipe: recipe({ servings: 1,
  ingredients: [ingredient({ seq: 1, name: "beans", purchaseGrams })] }),
localDate: "2026-10-01", slotId: "meal-3", servingsConsumed: 1, batchId: null }];
const price = (name: string, packageGrams: number, amount: number) => ({ identity: identity(name), packageGrams,
  amount, currency: "USD", locale: "US-CO", source: "store" as const, observedAt: "2026-09-30" });
const photoId = (name: string): IngredientIdentity => ({ foodRefId: null, foodDbId: null,
  catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: name });
const slotsOn = (...dates: string[]) => dates.map((localDate) => ({ localDate, slotId: "meal-3", targetKcal: null }));
const labels = (...words: string[]) => words.map((w) => parseCoverage(w)!) as CoverageLabel[];
const standard: PlanSchedule = { mealCount: 3, slotTimes: {}, shiftMinutes: 0 };
const lateRiser: PlanSchedule = { mealCount: 3, slotTimes: { "meal-1": "10:30", "meal-2": "15:30", "meal-3": "19:00" }, shiftMinutes: 0 };
const byName = <T extends { name: string }>(rows: T[], name: string) => rows.find((r) => r.name === name)!;
const aggDay = (over: Partial<AggregateOptions> = {}, p: ShoppingPeriod = period()) =>
  agg([used("2026-10-01", "dinner", "b")], over, p);
const rec = (id: string, name: string, over: Parameters<typeof eligible>[0] = {}) =>
  eligible({ recipeId: id, revisionId: `${id}-v1`, name, ...over });
const ing = (name: string, foodRefId = name) => [ingredient({ seq: 1, name, foodRefId })];

describe("whole-period planner", () => {
  it("sizes portions, multiplies for people, prefers protein-rich recipes (S3), and ranks taste (W10b)", () => {
    const sized = planWith({ period: period({ people: 3 }), slots: [{ localDate: "2026-10-01", slotId: "meal-3", targetKcal: 200 }],
      candidates: [eligible({ nutritionPerServing: { kcal: known(400) } })] });
    expect([sized.choices[0].servingFraction, sized.choices[0].servingsConsumed,
      byName(sized.shopping.lines, "beans").needGrams]).toEqual([0.5, 1.5, 75]);
    const poor = eligible({ recipeId: "poor", revisionId: "poor-v1", name: "Plain rice",
      nutritionPerServing: { kcal: known(500), protein: known(8) } });
    const rich = eligible({ recipeId: "rich", revisionId: "rich-v1", name: "Bean and egg bowl",
      nutritionPerServing: { kcal: known(500), protein: known(39) } });
    const slot = { localDate: "2026-10-01", slotId: "meal-3", targetKcal: 500, targetProtein: 40 };
    const withProtein = planWith({ candidates: [poor, rich], slots: [slot] });
    expect(withProtein.choices[0]).toMatchObject({ candidateRevisionId: "rich-v1", proteinGapGrams: -1 });
    expect(withProtein.compromise.some((l) => /short of the protein/.test(l))).toBe(false);
    expect(planWith({ candidates: [poor, rich], slots: [{ ...slot, targetProtein: null }] }).choices[0].proteinGapGrams).toBeNull();
    const short = planWith({ candidates: [poor], slots: [slot] });
    expect(short.choices[0].proteinGapGrams).toBe(-32);
    expect(short.compromise).toContain("Plain rice is 32 g short of the protein for 2026-10-01 meal-3.");
    const mystery = planWith({ candidates: [eligible({ name: "Mystery stew",
      nutritionPerServing: { kcal: known(500) } })], slots: [slot] });
    expect(mystery.choices[0].proteinGapGrams).toBeNull();
    expect(mystery.compromise).toContain("Mystery stew's protein is not measured, so 2026-10-01 meal-3 may be short.");
    const beef = eligible({ recipeId: "beef", revisionId: "beef-v1", name: "Beef bowl",
      nutritionPerServing: { kcal: known(500) }, ingredients: [ingredient({ seq: 1, name: "ground beef" })] });
    const turkey = eligible({ recipeId: "turkey", revisionId: "turkey-v1", name: "Turkey bowl",
      nutritionPerServing: { kcal: known(500) }, ingredients: [ingredient({ seq: 1, name: "ground turkey" })] });
    const taste: RecipeTaste = { values: { "ground turkey": { base: 1.5 }, "ground beef": { base: -0.5 } } as TasteValues, alias: {} };
    expect(planWith({ slots: [{ ...slot, targetProtein: undefined }], candidates: [beef, turkey], taste })
      .choices[0].candidateRevisionId).toBe("turkey-v1");
    expect(planWith({ slots: [{ ...slot, targetProtein: undefined }], candidates: [beef] })
      .choices[0].candidateRevisionId).toBe("beef-v1");
  });
  it("enforces windows, strict/quantity/stale-pantry locks (JD-005), and no-cook rules", () => {
    expect([periodWindows(period({ endDate: "2026-10-31" })).length,
      periodWindows(period({ endDate: "2026-10-05" })).length]).toEqual([5, 1]);
    const strict = planWith({ period: period({ lockMode: "ingredients" }),
      basket: [identity("beans")], pins: [identity("beans")] });
    expect([strict.choices.length, strict.shopping.lines.length, strict.unmetPins.length]).toEqual([0, 0, 1]);
    expect(strict.unfilledSlots[0].reasons[0]).toMatch(/including seasoning/);
    const qty = planWith({ period: period({ lockMode: "available_quantities" }), basket: [identity("beans"), identity("salt")],
      aggregate: { identityFor, pantry: [pantryRow("beans", { confirmedGrams: null })] } });
    expect([qty.choices.length, qty.unfilledSlots[0].reasons.includes("Confirmed pantry quantity is insufficient or unknown.")])
      .toEqual([0, true]);
    const lockReasons = (lockMode: "ingredients" | "available_quantities", basket: string[], confirmedAt: string) =>
      planWith({ period: period({ lockMode, timezone: "UTC" }), basket: basket.map((n) => identity(n)),
        aggregate: { identityFor, asOf: "2026-10-01", pantry: [pantryRow("beans", { confirmedGrams: 5000, confirmedAt }),
          pantryRow("salt", { confirmedGrams: 5000, confirmedAt: "2026-09-30T12:00:00Z" })] } })
        .unfilledSlots.flatMap((s) => s.reasons);
    const ask = ["Confirm you still have beans: last confirmed over 14 days ago."];
    expect([lockReasons("ingredients", [], "2026-09-16T12:00:00Z"),
      lockReasons("available_quantities", ["beans"], "2026-09-16T12:00:00Z"),
      lockReasons("ingredients", [], "2026-09-17T12:00:00Z")]).toEqual([ask, ask, []]);
    const heated = planWith({ period: period({ effort: "none" }), candidates: [eligible({ effort: "none" })] });
    expect(heated.choices).toHaveLength(0);
    expect(heated.unfilledSlots[0].reasons[0]).toMatch(/no cooking/);
    const salad = eligible({ effort: "none", name: "Bean salad", steps: [{ seq: 1, text: "Mix the beans and salt, then serve." }] });
    expect([planWith({ period: period({ effort: "standard", mode: "simple" }), candidates: [salad] }).choices.length,
      planWith({ period: period({ effort: "none", mode: "simple" }), candidates: [salad] }).choices.length]).toEqual([1, 1]);
  });
  it.each([[80.12345, 30.12345], [80.6, 30.6]])("carries %s g of stock into the next week without rounding it", (confirmedGrams, left) => {
    const plan = planWith({ period: period({ endDate: "2026-10-08" }), slots: slotsOn("2026-10-01", "2026-10-08"),
      aggregate: { identityFor, pantry: [pantryRow("beans", { confirmedGrams })] } });
    const { id } = byName(plan.shopping.lines, "beans");
    expect(plan.replenishment.map((w) => w.lines.find((l) => l.lineId === id)!.confirmedStockGrams)).toEqual([50, left]);
  });
  it("handles pins, batch windows, pantry reservation, unknown conversion, checkout cost, and kept slots", () => {
    const salad = eligible({ recipeId: "salad", revisionId: "salad-v1", name: "Bean salad", effort: "none",
      steps: [{ seq: 1, text: "Mix the beans and oil." }],
      ingredients: [ingredient({ seq: 1, name: "beans" }), ingredient({ seq: 3, name: "oil" })] });
    const pinned = planWith({ period: period({ budgetAmount: 10 }), candidates: [eligible(), salad],
      basket: [identity("oil")], pins: [identity("oil")] });
    expect([pinned.choices[0].recipe.recipeId, pinned.unmetPins, pinned.shopping.price.budgetMet]).toEqual(["salad", [], null]);
    expect(pinned.compromise).toContainEqual(expect.stringMatching(/budget cannot be confirmed/));
    const weekSplit = planWith({ period: period({ endDate: "2026-10-14" }),
      slots: ["2026-10-07", "2026-10-08"].map((localDate) => ({ localDate, slotId: "dinner", targetKcal: null })) });
    const three = planWith({ period: period({ endDate: "2026-10-14" }), slots: slotsOn("2026-10-01", "2026-10-04", "2026-10-08") });
    const sum = (rows: { needGrams: number | null }[]) => rows.reduce((t, r) => t + (r.needGrams ?? 0), 0);
    const [w1, w2, whole] = [sum(three.replenishment[0].lines), sum(three.replenishment[1].lines), sum(three.shopping.lines)];
    expect([weekSplit.choices[0].batchId !== weekSplit.choices[1].batchId, weekSplit.replenishment.map((w) => w.lines.length),
      new Set(three.choices.map((r) => r.batchId)).size, w1 > 0, w2 > 0]).toEqual([true, [2, 2], 3, true, true]);
    expect(w1 + w2).toBeCloseTo(whole, 4);
    const resv = planWith({ period: period({ endDate: "2026-10-08" }), slots: slotsOn("2026-10-01", "2026-10-08"),
      aggregate: { identityFor, pantry: [pantryRow("beans", { confirmedGrams: 80 })] } });
    const beanId = byName(resv.shopping.lines, "beans").id;
    expect(resv.replenishment.map((r) => r.lines.find((l) => l.lineId === beanId)!)
      .map((r) => [r.needGrams, r.confirmedStockGrams, r.buyGrams])).toEqual([[50, 50, 0], [50, 30, null]]);
    const cooked = eligible({ ingredients: [ingredient({ seq: 1, name: "cooked rice",
      state: "cooked", purchaseGrams: null, purchaseConversionStatus: "unknown" })] });
    for (const wk of planWith({ period: period({ endDate: "2026-10-08" }), candidates: [cooked],
      slots: slotsOn("2026-10-01", "2026-10-08") }).replenishment) {
      expect(wk.lines[0]).toMatchObject({ needGrams: null, confirmedStockGrams: null, buyGrams: null });
    }
    const cheap = planWith({ period: period({ budgetAmount: 20 }), candidates: [
      eligible({ recipeId: "expensive", revisionId: "a-expensive", ingredients: ing("steak") }),
      eligible({ recipeId: "cheap", revisionId: "z-cheap", ingredients: ing("lentils") }),
    ], aggregate: { identityFor, prices: [price("steak", 100, 18), price("lentils", 100, 2)] } });
    expect(cheap.choices[0].recipe.recipeId).toBe("cheap");
    const chosen = rec("chosen", "Chosen", { ingredients: ing("lentils") });
    const kp = planWith({ period: period({ people: 2, endDate: "2026-10-02" }),
      slots: [{ localDate: "2026-10-02", slotId: "dinner", targetKcal: null }],
      kept: [{ localDate: "2026-10-01", slotId: "dinner", recipe: chosen, servingFraction: 1.5, selectionId: "selection-1" }],
      candidates: [chosen, eligible({ recipeId: "other", revisionId: "a-other-v1" })], pins: [identity("lentils")] });
    expect(kp.choices.find((r) => r.keptSelectionId === "selection-1")).toMatchObject({ localDate: "2026-10-01",
      slotId: "dinner", servingFraction: 1.5, servingsConsumed: 3, batchId: "kept:selection-1",
      preparedOn: "2026-10-01", recipe: { revisionId: "chosen-v1" } });
    expect(byName(kp.shopping.lines, "lentils").sources.filter((s) => s.localDate === "2026-10-01")
      .map((s) => s.requiredGrams)).toEqual([150]);
    const fresh = kp.choices.filter((r) => !r.keptSelectionId);
    expect([kp.unmetPins, fresh.length, fresh[0].batchId !== "kept:selection-1"]).toEqual([[], 1, true]);
    expect(() => planWith({ kept: [{ localDate: "2026-10-01", slotId: "dinner", recipe: eligible(),
      servingFraction: 1, selectionId: "selection-1" }] })).toThrow(/kept slot/);
  });
});
describe("shopping aggregation", () => {
  it("batches, separates variants, preserves edits/UUIDs, scopes pantry/price, and enforces JD-005 14/15-day rule", () => {
    const batched = agg([used("2026-10-01", "dinner", "batch-1"), used("2026-10-02", "lunch", "batch-1")],
      { pantry: [pantryRow("beans", { confirmedGrams: 40 })], packages: [{ identity: identity("beans"), grams: 50 }] });
    expect(byName(batched.lines, "beans")).toMatchObject({ needGrams: 100, confirmedStockGrams: 40, buyGrams: 100 });
    expect([byName(batched.lines, "beans").sources.length, byName(batched.lines, "salt").needGrams]).toEqual([2, 100]);
    const bread = recipe({ recipeId: "bread", revisionId: "bread-v1", ingredients: [
      ingredient({ seq: 1, name: "bread A", foodRefId: "bread-a", purchaseGrams: 50 }),
      ingredient({ seq: 2, name: "bread B", foodRefId: "bread-b", purchaseGrams: 50 }),
      ingredient({ seq: 3, name: "gluten free bread", foodRefId: "bread-gf", purchaseGrams: 50 })] });
    const variants = agg([{ recipe: bread, localDate: "2026-10-01", slotId: "dinner", batchId: "b", servingsConsumed: 2 }],
      { identityFor: (l) => l.foodRefId === "bread-gf" ? identity("bread", "gluten-free") : identity("bread") });
    expect(variants.lines.map((l) => l.needGrams).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([50, 100]);
    const beans = byName(aggDay().lines, "beans");
    const manual = { ...beans, id: "manual-1", origin: "manual" as const, category: "manual" as const,
      sources: [], name: "birthday candles", checked: true };
    const next = agg([used("2026-10-01", "dinner", "b"), used("2026-10-03", "dinner", "another")],
      { existingLines: [{ ...beans, checked: true, note: "aisle 2" }, manual] });
    expect(byName(next.lines, "beans")).toMatchObject({ needGrams: 100, checked: false, note: "aisle 2" });
    expect([byName(next.lines, "birthday candles").checked, next.diff.find((r) => r.lineId === beans.id)?.additionalNeedGrams])
      .toEqual([true, 50]);
    const uid = "e657a54d-40e1-4475-a010-5f7f9ddab467";
    expect(byName(aggDay({ existingLines: [{ ...beans, id: uid, checked: true }] }).lines, "beans"))
      .toMatchObject({ id: uid, checked: true });
    const unk = agg([{ recipe: recipe({ ingredients: [ingredient({ seq: 1, name: "cooked rice",
      state: "cooked", purchaseGrams: null, purchaseConversionStatus: "unknown" })] }),
    localDate: "2026-10-01", slotId: "dinner", batchId: null, servingsConsumed: 1 }], {}, period({ budgetAmount: 20 }));
    expect([unk.lines[0].needGrams, unk.price.budgetMet]).toEqual([null, null]);
    expect(unk.issues).toContainEqual(expect.stringMatching(/Raw purchase/));
    const scoped = aggDay({ pantry: [pantryRow("beans", { id: "other", userId: "account-b", confirmedGrams: 999 })],
      prices: [price("beans", 100, 5), price("salt", 100, 2)] }, period({ budgetAmount: 20 }));
    expect(byName(scoped.lines, "beans").confirmedStockGrams).toBe(0);
    expect(scoped.price).toMatchObject({ estimatedCheckoutAmount: 7, budgetMet: true, pricedLines: 2, requiredLines: 2 });
    const utc = period({ timezone: "UTC" });
    const d14 = byName(aggDay({ pantry: [pantryRow("beans", { confirmedGrams: 40,
      confirmedAt: "2026-09-17T12:00:00Z" })], asOf: "2026-10-01" }, utc).lines, "beans");
    const d15Agg = aggDay({ pantry: [pantryRow("beans", { confirmedGrams: 40,
      confirmedAt: "2026-09-16T12:00:00Z" })], asOf: "2026-10-01" }, utc);
    const d15 = byName(d15Agg.lines, "beans");
    expect([d14.confirmedStockGrams, d14.pantryCheck, d15.confirmedStockGrams]).toEqual([40, undefined, 0]);
    expect(d15.pantryCheck).toMatchObject({ staleGrams: 40, confirmedAt: "2026-09-16T12:00:00Z" });
    expect(d15Agg.issues).toContain(d15.pantryCheck?.prompt);
  });
});
describe("coverage (O4) and W024 regressions (A048, A046, A018)", () => {
  it("places coverage by slot clock, handles fallbacks/one-to-one/counts, and prefers occasion recipes", () => {
    expect(slotClocksFor(standard).map((r) => [r.slotId, r.time, r.occasion]))
      .toEqual([["meal-1", "08:00", "breakfast"], ["meal-2", "12:30", "lunch"], ["meal-3", "18:30", "dinner"]]);
    expect(slotClocksFor({ ...standard, shiftMinutes: 150 })[0]).toMatchObject({ time: "10:30", occasion: "lunch" });
    expect(slotClocksFor(standard, { "meal-1": { time: "11:00" } })[0]).toMatchObject({ time: "11:00", occasion: "lunch" });
    expect(slotClocksFor(standard, { "meal-1": { time: "late" } })[0]).toMatchObject({ time: "08:00" });
    const lateClocks = slotClocksFor(lateRiser);
    expect(placeCoverage(labels("lunch", "dinner"), "2026-10-01", lateClocks))
      .toMatchObject({ fallbacks: [], slots: [{ slotId: "meal-1", occasion: "lunch" }, { slotId: "meal-3", occasion: "dinner" }] });
    const fb = placeCoverage(labels("breakfast", "dinner"), "2026-10-01", lateClocks);
    const none = placeCoverage(labels("snack"), "2026-10-01", slotClocksFor(standard));
    expect([fb.slots.map((r) => r.slotId), fb.fallbacks, none]).toEqual([["meal-1", "meal-3"],
      [{ localDate: "2026-10-01", occasion: "breakfast", slotId: "meal-1" }],
      { slots: [], fallbacks: [{ localDate: "2026-10-01", occasion: "snack", slotId: null }] }]);
    expect(describeFallbacks([...fb.fallbacks, { localDate: "2026-10-02", occasion: "breakfast", slotId: "meal-1" }, ...none.fallbacks]))
      .toEqual(["No meal in your schedule falls at breakfast time on 2026-10-01, 2026-10-02; breakfast is planned in Meal 1 instead.",
        "Snack is not planned on 2026-10-01: no free meal in your schedule falls at snack time."]);
    const oneToOne = placeCoverage(labels("breakfast", "lunch"), "2026-10-01", lateClocks);
    expect(oneToOne).toMatchObject({ slots: [{ slotId: "meal-1", occasion: "lunch" }],
      fallbacks: [{ localDate: "2026-10-01", occasion: "breakfast", slotId: null }] });
    expect([placeCoverage(labels("lunch", "breakfast"), "2026-10-01", lateClocks), describeFallbacks(oneToOne.fallbacks)])
      .toEqual([oneToOne, ["Breakfast is not planned on 2026-10-01: no free meal in your schedule falls at breakfast time."]]);
    expect(placeCoverage(labels("meal-1", "breakfast"), "2026-10-01", slotClocksFor(standard)))
      .toMatchObject({ slots: [{ slotId: "meal-1" }], fallbacks: [] });
    expect(placeCoverage(labels("meal-1", "breakfast"), "2026-10-01", lateClocks))
      .toMatchObject({ slots: [{ slotId: "meal-1" }], fallbacks: [{ localDate: "2026-10-01", occasion: "breakfast", slotId: null }] });
    expect(describeFallbacks(confirmFallbacks([{ localDate: "2026-10-01", occasion: "breakfast", slotId: "meal-1" },
      { localDate: "2026-10-02", occasion: "breakfast", slotId: "meal-1" }], new Set(["2026-10-01:meal-1"]))))
      .toEqual(["No meal in your schedule falls at breakfast time on 2026-10-01; breakfast is planned in Meal 1 instead.",
        "Breakfast is not planned on 2026-10-02: no free meal in your schedule falls at breakfast time."]);
    expect(placeCoverage(labels("breakfast", "dinner"), "2026-10-01",
      slotClocksFor({ mealCount: 6, slotTimes: {}, shiftMinutes: 0 })).slots.map((r) => r.slotId)).toEqual(["meal-1", "meal-6"]);
    expect([parseCoverage("Meal-2"), parseCoverage("brunch"), scheduleMealCount(5, 1500),
      scheduleMealCount(null, 2400), scheduleMealCount(null, null)])
      .toEqual([{ kind: "slot", slotId: "meal-2" }, null, 5, 4, 3]);
    const plan = (occasion: "breakfast" | "lunch", candidates = [oatsRecipe, bowlRecipe], extra = {}) =>
      planWith({ period: period({ endDate: "2026-10-01" }), candidates,
        slots: [{ localDate: "2026-10-01", slotId: "meal-1", targetKcal: null, occasion }], ...extra });
    expect([plan("breakfast").choices[0].recipe.name, plan("lunch").choices[0].recipe.name]).toEqual(["Overnight oats", "Steak bowl"]);
    const missing = plan("breakfast", [bowlRecipe]);
    expect([missing.choices[0].recipe.name, missing.unfilledSlots]).toEqual(["Steak bowl", []]);
    expect(missing.compromise).toContain("No breakfast recipe fit Meal 1 on 2026-10-01; it gets Steak bowl instead.");
    const pinned = plan("breakfast", [oatsRecipe, bowlRecipe], { basket: [identity("beef")], pins: [identity("beef")] });
    expect([pinned.choices[0].recipe.name, pinned.compromise.some((l) => l.startsWith("No breakfast recipe"))])
      .toEqual(["Steak bowl", false]);
  });
  it("handles photo rows (A048), batch reuse cap (A046), and exact package rounding (A018)", () => {
    expect(() => identityKey(photoId("carrots"))).not.toThrow();
    expect(identityKey(photoId("carrots"))).toBe(identityKey(photoId("carrots")));
    expect(identityKey(photoId("carrots"))).not.toBe(identityKey(photoId("rice")));
    expect(identityKey(photoId("beans"))).not.toBe(identityKey(identity("beans")));
    for (const grams of [null, 0, 250]) {
      const res = planWith({ slots: [{ localDate: "2026-10-01", slotId: "meal-3", targetKcal: 200 }],
        aggregate: { identityFor, pantry: [pantryRow("beans", { id: "photo-beans",
          identity: photoId("beans"), confirmedGrams: grams, source: "photo" })] } });
      expect([res.choices.length, byName(res.shopping.lines, "beans").confirmedStockGrams]).toEqual([1, 0]);
    }
    expect(() => agg([{ recipe: recipe(), localDate: "2026-10-01", slotId: "meal-3", servingsConsumed: 1, batchId: null }],
      { pantry: [pantryRow("carrots", { id: "photo-carrots", identity: photoId("carrots"), confirmedGrams: 300, source: "photo" })],
        existingLines: [shopLine({ id: "c1d7cf9a-55a2-4f4b-9a49-f4d6a3fd8d55", periodId: "period-1", origin: "plan",
          name: "carrots", identity: photoId("carrots"), category: "core", needGrams: 100, confirmedStockGrams: 0,
          buyGrams: 100, purchaseConversionStatus: "known" })] })).not.toThrow();
    const reused = planWith({ candidates: [eligible({ servings: 4 })],
      slots: slotsOn("2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04").map((s) => ({ ...s, targetKcal: 100 })) });
    expect(reused.choices).toHaveLength(4);
    const firstDay = new Map<string, string>();
    for (const c of reused.choices) {
      const first = firstDay.get(c.batchId!) ?? c.localDate;
      firstDay.set(c.batchId!, first);
      expect((Date.parse(c.localDate) - Date.parse(first)) / 86_400_000).toBeLessThanOrEqual(2);
      expect(c.preparedOn).toBe(first);
    }
    expect(reused.choices[3].batchId).not.toBe(reused.choices[0].batchId);
    for (const [pack, count] of [[340.2, 7], [170.1, 7]]) {
      const need = Math.round(pack * count * 10_000) / 10_000;
      const s = agg(singleUse(need), { packages: [{ identity: identity("beans"), grams: pack }],
        prices: [price("beans", pack, 2)] }, period({ budgetAmount: 1000 }));
      expect([byName(s.lines, "beans").needGrams, byName(s.lines, "beans").buyGrams, s.price.estimatedCheckoutAmount])
        .toEqual([need, need, count * 2]);
    }
    const oz = agg(singleUse(300), { packages: [{ identity: identity("beans"), grams: 340.1942775 }],
      prices: [price("beans", 340.1942775, 3)] }, period({ budgetAmount: 10 }));
    expect([oz.lines[0].buyGrams, oz.price.estimatedCheckoutAmount, oz.price.budgetMet]).toEqual([340.1943, 3, true]);
    expect(agg(singleUse(2381.5), { packages: [{ identity: identity("beans"), grams: 340.2 }] }).lines[0].buyGrams).toBe(2721.6);
    expect(planWith({ candidates: [eligible({ servings: 1, ingredients: [ingredient({ seq: 1, name: "beans", purchaseGrams: 2381.4 })] })],
      slots: slotsOn("2026-10-01"), aggregate: { identityFor, packages: [{ identity: identity("beans"), grams: 340.2 }] } })
      .replenishment[0].lines[0].buyGrams).toBe(2381.4);
  });
});

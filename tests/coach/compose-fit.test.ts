import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/typesafe", () => ({ systemOne: vi.fn(async () => null) }));

import { composeMeal, itemFoodKey, type ComposedItem, type ComposedMeal } from "@/lib/coach/compose";
import { composeTemplateMeal } from "@/lib/coach/compose-template";
import { coveredMacros, fitNote, fitsTarget, macrosFor, sizeItems, type MealMacros } from "@/lib/coach/compose-size";
import { fitNamedMealPortions } from "@/lib/coach/fit-portions";
import { suggestOptions, type SuggestPorts } from "@/lib/coach/suggest";
import { composedMealSchema } from "@/lib/coach/ui-blocks";
import { renderToolResult } from "@/lib/coach/envelope";
import { isFoodKey } from "@/lib/meals/food-key";
import type { FocusRanking } from "@/lib/meals/plate";
import { coverageOf, focusNameKey } from "@/lib/shopping/focus";
import { mapCatalogFoodHit } from "@/lib/server/coach";
import type { FoodDetail, FoodSearchHit } from "@/lib/server/catalog";
import type { FoodHit } from "@/lib/coach/executors";
import { fitLine } from "@/components/CoachComposedCard";
import { F, FIVE_MEAL, OPEN_PROFILE, searchOver } from "@/tests/coach/meal-template-fixtures";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { eats, F as MF } from "@/tests/helpers/meal-foods";
import { inputsFor, openSnapshot } from "@/tests/helpers/open-snapshot";

const REF = (n: string) => `3f1b1a2c-0000-4000-8000-0000000000${n}`;
const OWN = "food:6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f12";
const TARGET = { kcal: 700, protein: 45, carbs: 70, fat: 22 };
const hit = (over: Partial<FoodHit> = {}): FoodHit => ({
  foodRefId: REF("c1"), name: "Chicken breast, roasted", brand: null,
  kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6,
  prefStatus: "eats", catalogFoodRevisionId: 11, allergenTags: [], category: null, ...over,
});
const chicken = hit();
const cornWrap = hit({ foodRefId: REF("w2"), name: "Tortilla, corn", kcalPer100g: 220, proteinPer100g: 6,
  carbsPer100g: 45, fatPer100g: 3, catalogFoodRevisionId: 13 });
const salmon = hit({ foodRefId: REF("s1"), name: "Salmon, Atlantic, cooked", kcalPer100g: 206, proteinPer100g: 22,
  fatPer100g: 12, catalogFoodRevisionId: 41, portionGrams: 120 });
const search = (byTerm: Record<string, FoodHit[]>) => vi.fn(async (_u: string, q: string) => (byTerm[q] ?? []) as never);
const focusOver = (names: string[]): FocusRanking => {
  const used = new Set(names.map(focusNameKey));
  return { coverageOf: (items) => coverageOf(items, used) };
};

describe("compose-fit and fitNamedMealPortions", () => {
  const mkItem = (name: string, kcal: number, protein: number, carbs: number, fat: number, g: number, i: number): ComposedItem => {
    const per = { kcalPer100g: kcal, proteinPer100g: protein, carbsPer100g: carbs, fatPer100g: fat };
    return { name, foodRefId: REF(`0${i}`), catalogFoodRevisionId: null, grams: g, ...per, macros: macrosFor(per, g), verdict: "allowed" };
  };
  const mkMeal = (items: ComposedItem[], target: MealMacros): ComposedMeal => {
    const totals = items.reduce((s, r) => ({ kcal: s.kcal + r.macros.kcal, protein: s.protein + r.macros.protein,
      carbs: s.carbs + r.macros.carbs, fat: s.fat + r.macros.fat }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
    return { wish: "Chicken and rice", slot: "meal-2", items, totals, target, flagged: [], fitsTarget: fitsTarget(totals, target),
      fitNote: null };
  };

  it.each([
    [{ kcal: 700, protein: 45, carbs: 70, fat: 4 }, TARGET, ["carb", "protein"]],
    [{ kcal: 700, protein: 12, carbs: 8, fat: 30 }, TARGET, ["fat"]],
    [{ kcal: 0, protein: 0, carbs: 0, fat: 0 }, { kcal: 0, protein: 0, carbs: 0, fat: 0 }, ["carb", "fat", "protein"]],
    [{ kcal: 200, protein: 9, carbs: 70, fat: 4 }, TARGET, ["carb"]],
  ])("coveredMacros(%j)", (totals, target, expected) => { expect([...coveredMacros(totals, target)].sort()).toEqual(expected); });

  it("handles incomplete complements, covered proteins, slot floors, fit notes, and fitLine", async () => {
    const solo = await composeMeal("u1", { wish: "chicken", target: TARGET }, TEST_PROFILE, {
      searchFoods: search({ chicken: [{ ...chicken, portionGrams: 15 }], "Salmon, Atlantic, cooked": [salmon] }),
      eatsNames: async () => ["Salmon, Atlantic, cooked"] });
    expect(solo.incomplete).toBeDefined();
    expect(solo.items.map((i) => i.name)).toEqual(["Chicken breast, roasted"]);
    const covered = await composeMeal("u1", { wish: "chicken wrap", target: TARGET }, TEST_PROFILE, {
      searchFoods: search({ chicken: [chicken], wrap: [cornWrap], "Salmon, Atlantic, cooked": [salmon] }),
      eatsNames: async () => ["Salmon, Atlantic, cooked"] });
    expect(covered.items.filter((i) => i.addedFor)).toEqual([]);

    const bigCarb = { kcal: 600, protein: 22, carbs: 95, fat: 15 };
    const lifted = await composeMeal("u1", { wish: "chicken wrap", target: bigCarb }, TEST_PROFILE, {
      searchFoods: search({ chicken: [chicken], wrap: [{ ...cornWrap, proteinPer100g: 20 }] }), eatsNames: async () => [] });
    expect(lifted.items.find((i) => i.name === "Chicken breast, roasted")?.grams).toBeGreaterThan(0);
    expect(lifted.totals.protein).toBeGreaterThanOrEqual(bigCarb.protein);
    const grams = sizeItems([{ hit: cornWrap }, { hit: chicken }, { hit: chicken }], bigCarb);
    expect(grams[1]).toBeGreaterThan(grams[2]);

    const lunch = { kcal: 528, protein: 39, carbs: 72, fat: 10 };
    const snack = { kcal: 120, protein: 10, carbs: 10, fat: 4 };
    expect(fitsTarget({ kcal: 512, protein: 40, carbs: 70, fat: 8 }, lunch)).toBe(true);
    expect(fitNote({ kcal: 512, protein: 40, carbs: 70, fat: 8 }, lunch)).toBeNull();
    expect(fitsTarget({ kcal: 60, protein: 7, carbs: 6, fat: 2 }, { kcal: 85, protein: 7, carbs: 8, fat: 4 })).toBe(true);
    expect(fitsTarget({ kcal: 112, protein: 7, carbs: 10, fat: 4 }, snack)).toBe(false);
    expect(fitsTarget({ kcal: 120, protein: 9.5, carbs: 10, fat: 4 }, snack)).toBe(true);
    expect(fitsTarget({ kcal: 130, protein: 12.5, carbs: 10, fat: 4 }, snack)).toBe(true);
    expect(fitsTarget({ kcal: 528, protein: 39, carbs: 72, fat: 14 }, lunch)).toBe(false);
    expect(fitsTarget({ kcal: 488, protein: 39, carbs: 47, fat: 16 }, lunch)).toBe(false);
    expect(fitsTarget({ kcal: 900, protein: 80, carbs: 100, fat: 30 }, { kcal: 900, protein: 100, carbs: 100, fat: 30 }))
      .toBe(false);
    expect(fitNote({ kcal: 700, protein: 50, carbs: 70, fat: 10 }, TARGET))
      .toBe("Over on protein by 5 g, under on fat by 12 g for this slot");
    expect(fitNote({ kcal: 700, protein: 45, carbs: 70, fat: 22.4 }, { ...TARGET, fat: 22.0001 })).toBeNull();
    expect(await composeMeal("u1", { wish: "zzzz", target: TARGET }, TEST_PROFILE, { searchFoods: search({}) }))
      .toMatchObject({ items: [], fitsTarget: false, fitNote: null });
    const stored = { wish: "chicken wrap", slot: null, items: [], totals: TARGET, target: TARGET, flagged: [] };
    expect(fitLine({ ...stored, fitsTarget: false, fitNote: undefined })).toBe("This does not quite fit the slot");
    expect(fitLine({ ...stored, fitsTarget: true })).toBeNull();
    expect(fitLine({ ...stored, fitsTarget: false, fitNote: "Over on protein by 5 g" })).toBe("Over on protein by 5 g");
  });

  it("fitNamedMealPortions resizes deterministically, drops unfixable meals, and caps stretching at 2x", () => {
    const ch = mkItem("Chicken breast, cooked", 165, 31, 0, 3.6, 100, 0);
    const ri = mkItem("Rice, white, cooked", 130, 2.7, 28, 0.3, 250, 1);
    const target = { kcal: 440, protein: 43.6, carbs: 50.4, fat: 5 };
    const before = mkMeal([ch, ri], target);
    expect(before.totals.carbs).toBeGreaterThan(target.carbs * 1.1);
    expect(before.totals.protein).toBeLessThan(target.protein * 0.9);
    expect(before.fitsTarget).toBe(false);
    const fitted = fitNamedMealPortions(before);
    expect(fitted).toMatchObject({ fitsTarget: true, fitNote: null, target });
    expect(fitted.items.map((r) => r.name)).toEqual([ch.name, ri.name]);
    expect(fitted.items[0].grams).toBeGreaterThan(100);
    expect(fitted.items[1].grams).toBeLessThan(250);
    expect(fitted.items[0].macros.protein).toBeGreaterThan(fitted.items[1].macros.protein);
    expect(before.items.map((r) => r.grams)).toEqual([100, 250]);
    expect(fitNamedMealPortions(before).items.map((r) => r.grams)).toEqual(fitted.items.map((r) => r.grams));
    const unfix = mkMeal([mkItem(ch.name, 165, 31, 0, 3.6, 120, 0)], { kcal: 450, protein: 35, carbs: 50, fat: 10 });
    expect(fitNamedMealPortions(unfix)).toBe(unfix);
    expect(fitNamedMealPortions(mkMeal([mkItem(ch.name, 165, 31, 0, 3.6, 120, 0), ri],
      { kcal: 1100, protein: 47, carbs: 210, fat: 5 })).fitsTarget).toBe(false);
  });
});

describe("foodKey propagation, schema parsing, catalog mapping, and transcript redaction", () => {
  it("keeps valid keys across composeMeal/template/catalog/schema and drops malformed or leaked keys", async () => {
    expect(itemFoodKey({ foodKey: "catalog:42" })).toEqual({ foodKey: "catalog:42" });
    expect(itemFoodKey({ foodKey: OWN })).toEqual({ foodKey: OWN });
    for (const bad of [{}, { foodKey: "Chicken breast" }, { foodKey: "catalog:0" }]) expect(itemFoodKey(bad)).toEqual({});
    const rice = hit({ foodRefId: REF("02"), name: "Rice, white, cooked", kcalPer100g: 130,
      proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3, foodKey: "catalog:7" });
    const oil = hit({ foodRefId: REF("03"), name: "Olive oil", kcalPer100g: 884, proteinPer100g: 0,
      carbsPer100g: 0, fatPer100g: 100, foodKey: "catalog:9" });
    const meal = await composeMeal("u1", { wish: "chicken and rice", target: TARGET }, OPEN_PROFILE, {
      searchFoods: search({ chicken: [hit({ foodKey: OWN })], rice: [rice], "Olive oil": [oil] }), eatsNames: async () => ["Olive oil"] });
    expect(Object.fromEntries(meal.items.map((i) => [i.name, i.foodKey])))
      .toMatchObject({ "Chicken breast, roasted": OWN, "Rice, white, cooked": "catalog:7", "Olive oil": "catalog:9" });
    expect((await composeMeal("u1", { wish: "chicken", target: TARGET }, OPEN_PROFILE,
      { searchFoods: async () => [chicken] })).items[0]).not.toHaveProperty("foodKey");

    const foods = Object.values(F).map((food, i) => ({ ...food, foodKey: `catalog:${i + 1}` }));
    const tmpl = await composeTemplateMeal("u1", { wish: F.chicken.name, slot: "meal-3", target: FIVE_MEAL,
      anchorProtein: F.chicken.name, mealType: "dinner", mealClock: "19:00", rotation: 0 }, OPEN_PROFILE,
    { searchFoods: searchOver(foods), eatsNames: async () => foods.map((f) => f.name) });
    expect(tmpl.items.length).toBeGreaterThan(0);
    for (const item of tmpl.items) expect(isFoodKey(item.foodKey)).toBe(true);
    expect(tmpl.items[0].foodKey).toBe(foods.find((f) => f.name === tmpl.items[0].name)?.foodKey);

    const zero = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
    const row = { name: "Chicken", foodRefId: "r1", catalogFoodRevisionId: 11, grams: 150,
      kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6,
      macros: { kcal: 248, protein: 47, carbs: 0, fat: 5 }, verdict: "allowed" };
    expect(composedMealSchema.parse({ wish: "x", slot: null, flagged: [], fitsTarget: true, totals: zero, target: zero,
      items: [{ ...row, foodKey: OWN }, { ...row, foodKey: "my notes" }, row] }).items.map((i) => i.foodKey))
      .toEqual([OWN, undefined, undefined]);

    const detail = { catalogFoodId: 4242, revisionId: 11, per100g: {}, ingredients: [], kcalPer100g: 100,
      allergenEvidence: {}, checkedAllergens: [], ingredientsText: null, ingredientsTextIsLabel: false,
      policyCategories: [], defaultPortion: null } as unknown as FoodDetail;
    const sHit = { description: "Lentils", brand: null, prefStatus: null, source: "sr_legacy",
      policy: { verdict: "allowed" } } as unknown as FoodSearchHit;
    expect(mapCatalogFoodHit(sHit, detail, "ref-1").foodKey).toBe("catalog:4242");
    expect(mapCatalogFoodHit(sHit, { ...detail, catalogFoodId: undefined } as unknown as FoodDetail, "ref-1"))
      .not.toHaveProperty("foodKey");

    const text = renderToolResult({ name: "search_foods", ok: true, data: { data: {
      hits: [{ name: "Chicken", foodRefId: "r1", foodKey: OWN }], meal: { items: [{ name: "Rice", foodKey: "catalog:7" }] },
    } } } as never);
    expect(text).not.toContain("foodKey");
    expect(text).not.toContain(OWN);
    expect(text).toContain("Chicken");
    expect(text).toContain("Rice");
  });
});

describe("focus ranking in suggest_options and compose_meal", () => {
  it("ranks covered cards first, reads focus once, swaps compose_meal side, and stays unchanged without focus", async () => {
    const open = inputsFor(openSnapshot());
    const ports = (over: Partial<SuggestPorts> = {}): SuggestPorts => ({
      userId: "u1", profile: TEST_PROFILE, target: async () => ({ kcal: 500, protein: 35, carbs: 52.5, fat: 16.7 }),
      eatsNames: async () => [], searchFoods: async () => [], openWorld: async () => open, poolRefs: async () => ({}),
      universeRefs: async (_u, ids) => Object.fromEntries(ids.map((id, i) => [id,
        { foodRefId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, catalogFoodRevisionId: i + 1 }])), ...over,
    });
    const anchor = (c: { items: { part?: string; name: string }[] }) => c.items.find((i) => i.part === "anchor")?.name;
    const plain = await suggestOptions({ kind: "meal", count: 3, slot: "meal-2" }, ports());
    const first = anchor(plain[0]) as string;
    const focus = vi.fn(async () => focusOver(Object.values(open.foods).map((f) => f.name).filter((n) => n !== first)));
    const cards = await suggestOptions({ kind: "meal", count: 3, slot: "meal-2" }, ports({ focus }));
    expect(focus).toHaveBeenCalledTimes(1);
    expect(anchor(cards[0])).not.toBe(first);
    expect(cards[0].items.every((i) => i.name !== first)).toBe(true);
    expect((await suggestOptions({ kind: "meal", count: 3, slot: "meal-2" }, ports({ focus: async () => undefined }))).map(anchor))
      .toEqual(plain.map(anchor));

    const ch = hit({ name: MF.chicken.name, kcalPer100g: 156.4, catalogFoodRevisionId: null });
    const base = { searchFoods: async (_u: string, q: string) => (q === "chicken" ? [ch] : []), eatsNames: async () => [],
      pool: async () => eats(MF.rice, MF.bread, MF.toast, MF.broccoli, MF.tomato, MF.oliveOil) };
    const args = { wish: "chicken for dinner", target: { kcal: 650, protein: 45, carbs: 70, fat: 20 } };
    const names = (m: { items: { name: string }[] }) => m.items.map((i) => i.name);
    const baseMeal = await composeMeal("u1", args, OPEN_PROFILE, base);
    const side = baseMeal.items.filter((i) => i.name !== MF.chicken.name).sort((a, b) => b.macros.kcal - a.macros.kcal)[0].name;
    const listed = [MF.chicken, MF.rice, MF.bread, MF.toast, MF.broccoli, MF.tomato, MF.oliveOil]
      .map((f) => f.name).filter((n) => n !== side);
    const focused = await composeMeal("u1", args, OPEN_PROFILE, { ...base, focus: async () => focusOver(listed) });
    expect(names(focused)).toContain(MF.chicken.name);
    expect(names(focused)).not.toContain(side);
    expect(names(await composeMeal("u1", args, OPEN_PROFILE, { ...base, focus: async () => undefined }))).toEqual(names(baseMeal));
  });
});

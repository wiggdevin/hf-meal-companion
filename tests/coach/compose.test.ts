import { describe, expect, it } from "vitest";
import { clampMealTarget, composeMeal, wishTerms } from "@/lib/coach/compose";
import { fitNote, fitsTarget, macroSources, roleOf, sizeItems } from "@/lib/coach/compose-size";
import { composedActions, slotLabel } from "@/components/CoachComposedCard";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import type { FoodHit } from "@/lib/coach/executors";
import { REF, avocado, chicken, cornWrap, mkHit, namesOf, runCompose, searchMap } from "./_w4c1_compose";

const TARGET = { kcal: 700, protein: 45, carbs: 70, fat: 22 };
const wheatWrap = mkHit("w1", "Tortilla, wheat", 310, 8, 52, 7, { prefStatus: null, catalogFoodRevisionId: 12, allergenTags: ["gluten"] });
const eatsOil = mkHit("o1", "Olive oil", 884, 0, 0, 100, { catalogFoodRevisionId: 21, portionGrams: 14 });
const compose = (wish: string, by: Record<string, FoodHit[]>, opts: Parameters<typeof runCompose>[2] = {}) =>
  runCompose(wish, by, { target: TARGET, ...opts });

describe("reading the wish", () => {
  it.each([
    ["Can you give me a recipe for a chicken wrap that fits my daily macros?", ["chicken", "wrap"]],
    ["chicken chicken rice beans avocado salsa onion", ["chicken", "rice", "beans", "avocado"]],
  ])("extracts wish terms from %s", (wish, expected) => expect(wishTerms(wish)).toEqual(expected));

  it("reads a food's role off its own macros", () => {
    expect([roleOf(chicken), roleOf(cornWrap), roleOf(avocado)]).toEqual(["protein", "carb", "fat"]);
  });
});

describe("composing a meal", () => {
  it("clamps meal target to remaining macros", () => {
    expect(clampMealTarget({ kcal: 600, protein: 45, carbs: 70, fat: 50 }, { kcal: 1400, protein: 80, carbs: 160, fat: 40 }))
      .toEqual({ kcal: 600, protein: 45, carbs: 70, fat: 40 });
  });

  it("anchors on Eats-list protein and excludes banned names", async () => {
    const anchored = await compose("something filling", { "Chicken breast, roasted": [chicken] },
      { anchorProtein: "Chicken breast, roasted", eats: ["Chicken breast, roasted"] });
    expect([anchored.items[0].name, anchored.anchorProtein]).toEqual(["Chicken breast, roasted", "Chicken breast, roasted"]);
    const excluded = await compose("chicken avocado",
      { "Chicken breast, roasted": [chicken], chicken: [chicken], avocado: [avocado] },
      { anchorProtein: "Chicken breast, roasted", exclude: ["Avocado, raw"], eats: ["Chicken breast, roasted", "Avocado, raw"] });
    expect(namesOf(excluded)).not.toContain("Avocado, raw");
  });

  it("swaps a blocked food for a safe one, or marks it when none exists", async () => {
    const swapped = await compose("chicken wrap", { chicken: [chicken], wrap: [wheatWrap, cornWrap] });
    expect(namesOf(swapped)).toEqual(["Chicken breast, roasted", "Tortilla, corn"]);
    expect([swapped.items[1].insteadOf, swapped.flagged]).toEqual(["Tortilla, wheat", []]);
    const marked = await compose("chicken wrap", { chicken: [chicken], wrap: [wheatWrap] });
    expect(namesOf(marked)).toEqual(["Chicken breast, roasted", "Tortilla, wheat"]);
    expect([marked.flagged, marked.items[1].verdict]).toEqual([["Tortilla, wheat"], "blocked"]);
  });

  it("sizes grams near target, carries target when empty, skips null refs, and splits evenly", async () => {
    const sized = await compose("chicken wrap avocado", { chicken: [chicken], wrap: [cornWrap], avocado: [avocado] });
    expect(sized.items).toHaveLength(3);
    expect(Math.abs(sized.totals.protein - TARGET.protein)).toBeLessThanOrEqual(TARGET.protein * 0.15);
    const empty = await compose("zzzz", {});
    expect([empty.items, empty.fitsTarget, empty.target]).toEqual([[], false, TARGET]);
    expect((await compose("chicken", { chicken: [{ ...chicken, foodRefId: null }] })).items).toEqual([]);
    const grams = sizeItems([{ hit: chicken }, { hit: chicken }], { kcal: 700, protein: 60, carbs: 0, fat: 0 });
    expect(grams[0]).toBe(grams[1]);
    expect(grams[0] * 2 * 0.31).toBeGreaterThan(50);
  });
});

describe("composed card buttons and fit bar", () => {
  const meal = {
    wish: "chicken wrap", slot: "meal-2", items: [{
      name: "Chicken breast, roasted", foodRefId: REF("c1"), catalogFoodRevisionId: 11, grams: 145,
      kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6,
      macros: { kcal: 239, protein: 45, carbs: 0, fat: 5.2 }, verdict: "allowed" as const,
    }],
    totals: { kcal: 239, protein: 45, carbs: 0, fat: 5.2 }, target: TARGET, flagged: [], fitsTarget: true,
  };
  let n = 0;
  const clock = { date: "2026-09-16", at: "15:30" };

  it("builds log-as-snack, set-slot, save-recipe actions and slot labels", () => {
    const a = composedActions(meal, meal.slot, clock, () => `id-${n += 1}`);
    expect(a.log).toMatchObject({ kind: "log_meal", date: "2026-09-16", slot: "snack", at: "15:30" });
    expect(a.log.kind === "log_meal" && a.log.items[0].foodRefId).toBe(REF("c1"));
    expect(a.slot).toMatchObject({ kind: "set_slot_meal", slot: "meal-2" });
    expect(a.recipe).toMatchObject({ kind: "save_recipe", name: "chicken wrap" });
    const loose = composedActions({ ...meal, slot: null }, null, clock, () => "id-x");
    expect(loose.slot).toBeNull();
    expect(loose.log).toMatchObject({ slot: "snack" });
    const named = composedActions(meal, "meal-2", clock, () => "id-y");
    expect([named.log, named.slot]).toMatchObject([{ kind: "log_meal", slot: "snack" }, { kind: "set_slot_meal", slot: "meal-2" }]);
    expect([slotLabel("meal-2"), slotLabel("meal-6")]).toEqual(["Meal 2", "Meal 6"]);
  });

  it.each([
    [{ kcal: 700, protein: 45, carbs: 70, fat: 22 }, TARGET, true],
    [{ kcal: 735, protein: 49, carbs: 76, fat: 24 }, TARGET, true],
    [{ kcal: 700, protein: 30, carbs: 70, fat: 22 }, TARGET, false],
    [{ kcal: 700, protein: 45, carbs: 70, fat: 60 }, TARGET, false],
    [{ kcal: 1400, protein: 45, carbs: 70, fat: 22 }, TARGET, false],
    [{ kcal: 700, protein: 45, carbs: 70, fat: 5 }, { ...TARGET, fat: 0 }, true],
  ])("fitsTarget(%j, %j) -> %s", (actual, target, expected) => expect(fitsTarget(actual, target)).toBe(expected));
});

describe("her foods first and single complement rules", () => {
  const jerky = mkHit("j1", "Beef jerky", 410, 33, 30, 16, { catalogFoodRevisionId: 15, portionGrams: 28 });
  const fatChicken = mkHit("f1", "Fat, chicken", 900, 0, 0, 100, { prefStatus: null, catalogFoodRevisionId: 16, portionGrams: 13 });
  const pouch = mkHit("p1", "Fruit pouches, apple", 60, 0, 14, 0, { prefStatus: null, catalogFoodRevisionId: 17, portionGrams: 90 });
  const avoided: FoodHit = { ...cornWrap, foodRefId: REF("w9"), name: "Tortilla, corn (avoided)", prefStatus: "avoid" };
  const avoidedAvocado: FoodHit = { ...avocado, foodRefId: REF("a9"), name: "Avocado, raw (avoided)", prefStatus: "avoid" };
  const applePouch = mkHit("p2", "Fruit pouches, apple", 60, 0, 14, 9, { catalogFoodRevisionId: 22, portionGrams: 90 });
  const groundBeef = mkHit("b1", "Ground beef, 80/20, cooked", 272, 26, 0, 20, { catalogFoodRevisionId: 31, portionGrams: 85 });
  const wrap = (wish: string, extra: Record<string, FoodHit[]> = {}, eats: string[] = Object.keys(extra)) =>
    compose(wish, { chicken: [chicken], wrap: [cornWrap], ...extra }, { eats });

  it("prefers Eats names and falls back to catalog only for uncovered terms", async () => {
    const s1 = searchMap({ "Chicken breast, roasted": [chicken], wrap: [fatChicken] });
    const m1 = await composeMeal("u1", { wish: "chicken wrap", target: TARGET }, TEST_PROFILE,
      { searchFoods: s1, eatsNames: async () => ["Chicken breast, roasted", "Beef jerky"] });
    expect(m1.items[0].name).toBe("Chicken breast, roasted");
    expect(s1).toHaveBeenCalledWith("u1", "Chicken breast, roasted", 3);
    const s2 = searchMap({ wrap: [cornWrap], jerky: [chicken] });
    const m2 = await composeMeal("u1", { wish: "wrap", target: TARGET }, TEST_PROFILE,
      { searchFoods: s2, eatsNames: async () => ["Beef jerky"] });
    expect(m2.items[0].name).toBe("Tortilla, corn");
    expect(s2).toHaveBeenCalledWith("u1", "wrap", 3);
  });

  it("skips avoided foods and pouches, and bounds a single named food's grams", async () => {
    expect(namesOf(await compose("wrap", { wrap: [avoided, cornWrap] }, { eats: [] }))).toEqual(["Tortilla, corn"]);
    expect((await compose("pouches", { pouches: [pouch] }, { eats: [] })).items).toEqual([]);
    const grams = (await compose("jerky", { jerky: [jerky] }, { eats: [] })).items[0].grams;
    expect(grams).toBeGreaterThan(0);
    expect(grams).toBeLessThanOrEqual(4 * 28);
  });

  it("fills at most one safe Eats-list fat and names it", async () => {
    const one = await wrap("chicken wrap", { "Avocado, raw": [avocado] });
    expect(namesOf(one)).toEqual(expect.arrayContaining(["Chicken breast, roasted", "Tortilla, corn", "Avocado, raw"]));
    expect(one.totals.fat).toBeGreaterThan(0);
    const two = await wrap("chicken wrap", { "Avocado, raw": [avocado], "Olive oil": [eatsOil] });
    expect(two.incomplete).toBeUndefined();
    expect(two.items.filter((i) => i.name === "Avocado, raw" || i.name === "Olive oil")).toHaveLength(1);
    expect(namesOf(await wrap("chicken wrap", { "Avocado, raw (avoided)": [avoidedAvocado] }))).not.toContain("Avocado, raw (avoided)");
    expect(namesOf(await wrap("chicken wrap", { "Fruit pouches, apple": [applePouch] }))).not.toContain("Fruit pouches, apple");
    expect(namesOf(await wrap("chicken wrap", { avocado: [avocado] }, []))).not.toContain("Avocado, raw");
    expect(namesOf(await wrap("chicken wrap avocado", { avocado: [avocado], "Olive oil": [eatsOil] }, ["Olive oil"])))
      .not.toContain("Olive oil");
  });

  it("never adds a second protein source alongside the named protein", async () => {
    const m = await wrap("chicken wrap", { "Ground beef, 80/20, cooked": [groundBeef], "Olive oil": [eatsOil] });
    expect(namesOf(m)).not.toContain("Ground beef, 80/20, cooked");
    expect(namesOf(m)).toContain("Olive oil");
    expect((await wrap("chicken wrap", { "Ground beef, 80/20, cooked": [groundBeef] })).items.filter((i) => i.addedFor)).toEqual([]);
    expect([...macroSources(groundBeef)].sort()).toEqual(["fat", "protein"]);
    expect([...macroSources(eatsOil)]).toEqual(["fat"]);
    expect([...macroSources(chicken)]).toEqual(["protein"]);
  });

  it("holds the named protein share even with a large carb target", async () => {
    const meal = await compose("chicken wrap", { chicken: [chicken], wrap: [cornWrap] },
      { target: { kcal: 600, protein: 22, carbs: 95, fat: 15 }, eats: [] });
    expect(meal.items.find((i) => i.name === "Chicken breast, roasted")?.grams).toBeGreaterThanOrEqual(35);
  });
});

describe("the card says when the meal cannot fit the slot", () => {
  it.each([
    [{ kcal: 700, protein: 67, carbs: 70, fat: 22 }, "Over on protein by 22 g for this slot"],
    [{ kcal: 700, protein: 45, carbs: 52, fat: 22 }, "Under on carbs by 18 g for this slot"],
    [{ kcal: 900, protein: 45, carbs: 70, fat: 22 }, "Over on kcal by 200 kcal for this slot"],
    [{ kcal: 700, protein: 45, carbs: 70, fat: 22 }, null],
  ])("formats fitNote(%j) -> %s", (actual, expected) => expect(fitNote(actual, TARGET)).toBe(expected));

  it("sets fitNote on fit failure and omits it on incomplete combinations", async () => {
    const miss = await compose("chicken wrap", { chicken: [chicken], wrap: [cornWrap] }, { eats: [] });
    expect(miss.fitsTarget).toBe(false);
    expect(miss.fitNote).toBe(fitNote(miss.totals, miss.target));
    expect(miss.fitNote).toMatch(/for this slot$/);
    const inc = await compose("chicken", { chicken: [chicken] }, { eats: [] });
    expect([inc.fitsTarget, inc.fitNote]).toEqual([false, null]);
    expect(inc.incomplete).toBeDefined();
    expect(namesOf(inc)).toEqual(["Chicken breast, roasted"]);
  });
});

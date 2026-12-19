import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/typesafe", () => ({
  score: (instructions: string, criteria: readonly string[]) => ({ type: "score", instructions, criteria }),
  choice: (instructions: string, criteria: Record<string, string>) => ({ type: "choice", instructions, criteria }),
  systemOne: vi.fn(async () => null),
}));

import { composeMeal, type ComposedMeal } from "@/lib/coach/compose";
import type { FoodHit } from "@/lib/coach/executors";
import { suggestOptions, type SuggestPorts } from "@/lib/coach/suggest";
import { fitNamedMealPortions } from "@/lib/coach/suggest-candidates";
import { questionsFor } from "@/lib/coach/suggest-questions";
import { rankCandidates, rankingState, suggestionRank, timedLabel } from "@/lib/coach/suggest-rank";
import { inputsFor, openSnapshot, ownFood } from "@/tests/helpers/open-snapshot";
import { jevAll, jsonOf, makePorts } from "./_w4c3_suggest_harness";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fakeUniverseRefs: NonNullable<SuggestPorts["universeRefs"]> = async (_user, ids) =>
  Object.fromEntries(ids.map((id) => {
    const n = [...id].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) % 1e12, 7);
    return [id, { foodRefId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, catalogFoodRevisionId: 1 + (n % 9000) }];
  }));
const openRun = (args: Parameters<typeof suggestOptions>[0], over: Parameters<typeof makePorts>[1] = {}) =>
  suggestOptions(args, makePorts([], {
    target: { kcal: 500, protein: 35, carbs: 52.5, fat: 16.7 }, omitEvidence: true,
    openWorld: async () => inputsFor(openSnapshot()), poolRefs: async () => ({}), universeRefs: fakeUniverseRefs, ...over,
  }));

describe("open-world suggestions, fit, and time-aware rank", () => {
  it("returns admitted unique-anchor cards with minted refs and keeps Favored rows off Jev", async () => {
    const meal = await openRun({ kind: "meal", count: 3, slot: "meal-2" });
    expect(meal.length).toBeGreaterThanOrEqual(3);
    expect(meal.every((c) => c.items.length > 0 && c.items.every((i) => i.verdict === "allowed"))).toBe(true);
    expect((await openRun({ kind: "snack", count: 3, slot: "meal-4" },
      { target: { kcal: 220, protein: 10, carbs: 25, fat: 8 } })).length).toBeGreaterThanOrEqual(3);
    const five = await openRun({ kind: "meal", count: 5, slot: "meal-1" });
    const anchors = five.map((c) => c.items.find((i) => i.part === "anchor")?.name);
    expect(new Set(anchors).size).toBe(anchors.length);
    for (const item of five.flatMap((c) => c.items)) {
      expect([item.name, UUID.test(item.foodRefId)]).toEqual([item.name, true]);
      expect(item.catalogFoodRevisionId).toEqual(expect.any(Number));
    }
    expect(five.every((c) => c.allItemsOnEats === false)).toBe(true);
    const unresolved = await openRun({ kind: "meal", count: 5, slot: "meal-2" }, { universeRefs: async () => ({}) });
    expect(unresolved.flatMap((c) => c.items).some((i) => i.foodRefId.startsWith("universe:"))).toBe(false);
    const chicken = ownFood("11111111-1111-4111-8111-111111111111", "Chicken breast, grilled", "protein", [31, 0, 3.6]);
    const seen: { foods: { name: string }[] }[][] = [];
    const favored = await openRun({ kind: "meal", count: 5, slot: "meal-1" }, {
      openWorld: async () => inputsFor(openSnapshot({ favored: [chicken] }), [chicken]),
      systemOne: async (p) => {
        seen.push((p.state as unknown as { candidates: { foods: { name: string }[] }[] }).candidates);
        return jevAll()(p.state, p.questions);
      },
    });
    expect(favored.length).toBeGreaterThanOrEqual(3);
    expect(seen).toHaveLength(1);
    expect(seen[0].flatMap((c) => c.foods.map((f) => f.name))).not.toContain("Chicken breast, grilled");
  });
  it("guides no-cook wishes on open accounts and validates compose_meal universe refs", async () => {
    const noCook = await openRun({ kind: "meal", count: 3, wish: "what can I make without cooking?" });
    expect(noCook).toHaveLength(0);
    const { message } = jsonOf(noCook);
    expect(message).toMatch(/name a food you eat just as it is/i);
    expect(message).not.toMatch(/yogurt|fruit/i);
    expect(message).not.toMatch(/don't have an honest no-cook option/i);
    const hit: FoodHit = { foodRefId: "3f1b1a2c-0000-4000-8000-0000000000c1", name: "Chicken breast, grilled",
      brand: null, prefStatus: null, kcalPer100g: 156.4, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6,
      catalogFoodRevisionId: null, allergenTags: [], category: null };
    const comp = (universeRefs: SuggestPorts["universeRefs"]) => composeMeal(
      "u1", { wish: "chicken for dinner", target: { kcal: 650, protein: 45, carbs: 70, fat: 20 } },
      { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] },
      { searchFoods: async (_u, q) => (q === "chicken" ? [hit] : []), eatsNames: async () => [],
        pool: async () => ({}), poolRefs: async () => ({}), openWorld: async () => inputsFor(openSnapshot()), universeRefs });
    const resolved = await comp(fakeUniverseRefs);
    expect(resolved.incomplete).toBeUndefined();
    expect(resolved.items.length).toBeGreaterThan(1);
    expect(resolved.items.every((i) => UUID.test(i.foodRefId))).toBe(true);
    const missing = await comp(async () => ({}));
    expect(missing.incomplete?.reason).toMatch(/couldn't look up/);
    expect(missing.fitsTarget).toBe(false);
    expect(missing.items.every((i) => UUID.test(i.foodRefId))).toBe(true);
  });
  it("trims near-fit named meal portions and scores time-aware ranking", () => {
    const target = { kcal: 445.5, protein: 30.5, carbs: 52.75, fat: 12.5 };
    const densities = [{ kcal: 200, protein: 25, carbs: 20, fat: 5 }, { kcal: 201, protein: 8, carbs: 30, fat: 5 },
      { kcal: 100, protein: 2.9, carbs: 9.2, fat: 3.6 }];
    const meal: ComposedMeal = { wish: "Meal 4", slot: "meal-4", target, fitsTarget: false, flagged: [],
      totals: { kcal: 501, protein: 35.9, carbs: 59.2, fat: 13.6 },
      items: densities.map((d, i) => ({ name: `Food ${i}`, foodRefId: `3f1b1a2c-0000-4000-8000-00000000000${i}`,
        catalogFoodRevisionId: null, grams: 100, kcalPer100g: d.kcal, proteinPer100g: d.protein, carbsPer100g: d.carbs,
        fatPer100g: d.fat, macros: d, verdict: "allowed" as const })) };
    const fitted = fitNamedMealPortions(meal);
    expect([fitted.fitsTarget, fitted.target]).toEqual([true, target]);
    expect(fitted.totals.kcal).toBeLessThan(501);
    expect(fitted.items.map((i) => [i.foodRefId, i.verdict])).toEqual(meal.items.map((i) => [i.foodRefId, i.verdict]));
    expect(meal.items.every((i) => i.grams === 100)).toBe(true);
    const tMeal = (over: Partial<ComposedMeal>): ComposedMeal => ({ wish: "x", slot: "meal-1", items: [],
      totals: { kcal: 400, protein: 30, carbs: 40, fat: 12 }, target: { kcal: 400, protein: 30, carbs: 40, fat: 12 },
      flagged: [], fitsTarget: true, ...over });
    expect(rankingState({ kind: "meal", slot: "meal-1" },
      [{ meal: tMeal({ mealType: "breakfast", mealClock: "07:30" }), fit: 0.9, index: 0 }], undefined).slot.label)
      .toBe("Meal 1 — breakfast at 07:30");
    expect(timedLabel("Meal 2", { mealType: "other", mealClock: null })).toBe("Meal 2");
    expect(JSON.stringify(questionsFor("meal", 1))).toMatch(/time of day/);
    expect(suggestionRank(0.9, undefined, 1)).toBeCloseTo(0.9);
    expect(suggestionRank(0.9, undefined, 0)).toBeCloseTo(0.54);
    const odd = { meal: tMeal({ pairing: 0.3 }), fit: 0.95, index: 0, pairing: 0.3 };
    const usual = { meal: tMeal({ pairing: 1 }), fit: 0.85, index: 1, pairing: 1 };
    expect(rankCandidates([odd, usual], null, "meal")[0].candidate).toBe(usual);
  });
});

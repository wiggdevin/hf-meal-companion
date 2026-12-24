/** 2026-10-03/04 audit (b2 & r2): Eats-row safety, portion fit, wish negation, untimed slots, and small card fixes. */
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/ai/typesafe", () => ({ systemOne: vi.fn(async () => null) }));
vi.mock("@/lib/coach/policy", async (orig) => {
  const real = await orig<typeof import("@/lib/coach/policy")>();
  return { ...real, checkItem: vi.fn(real.checkItem) };
});

import type { ComposedItem, ComposedMeal } from "@/lib/coach/compose";
import { isEatsRow, pickComplement, wishTerms } from "@/lib/coach/compose";
import { composeTemplateMeal } from "@/lib/coach/compose-template";
import { fitsTarget, macrosFor, type MealMacros } from "@/lib/coach/compose-size";
import type { FoodHit } from "@/lib/coach/executors";
import { bandOf, fitNamedMealPortions, isUnitCount, sizeWithinBands, snap, stepTowardAim } from "@/lib/coach/fit-portions";
import { anchorSuitability, familyKey } from "@/lib/coach/meal-pairings";
import { isUntimed, mealTypeAt, resolveMealClock, templateOf } from "@/lib/coach/meal-type";
import { checkItem } from "@/lib/coach/policy";
import { portionBand, sidePartOf } from "@/lib/coach/portion-bands";
import { orderAnchors } from "@/lib/coach/suggest-anchors";
import { verdictsAt } from "@/lib/coach/suggest-candidates";
import { refusedBy, splitWish, stem } from "@/lib/coach/wish-negation";
import { ACTION_PROMPTS } from "@/lib/coach/actions/prompts";
import { restoreSlot, skipSlot } from "@/lib/coach/actions/skip-slot";
import { logWater } from "@/lib/coach/actions/log-water";
import { wholeCups } from "@/lib/water";
import { F, FIVE_MEAL, OPEN_PROFILE, food, searchOver } from "@/tests/coach/meal-template-fixtures";

const ALL = Object.values(F);
const names = (m: ComposedMeal) => m.items.map((i) => i.name);
const compose = (anchor: string, mealType: "breakfast" | "dinner", opts: {
  search?: (u: string, q: string, l: number) => Promise<FoodHit[]>; userWish?: string;
} = {}) => composeTemplateMeal("u1", { wish: anchor, slot: "meal-3", target: FIVE_MEAL, anchorProtein: anchor, mealType,
  mealClock: mealType === "breakfast" ? "07:30" : "19:00", rotation: 0, userWish: opts.userWish ?? null,
}, OPEN_PROFILE, { searchFoods: opts.search ?? searchOver(ALL), eatsNames: async () => ALL.map((h) => h.name) });
const item = (h: FoodHit, grams: number, part?: ComposedItem["part"]): ComposedItem => ({
  name: h.name, foodRefId: h.foodRefId!, catalogFoodRevisionId: null, grams, kcalPer100g: h.kcalPer100g,
  proteinPer100g: h.proteinPer100g ?? null, carbsPer100g: h.carbsPer100g ?? null, fatPer100g: h.fatPer100g ?? null,
  macros: macrosFor(h, grams), verdict: "allowed", ...(part ? { part } : {}),
});
const meal = (items: ComposedItem[], target: MealMacros): ComposedMeal => {
  const totals = items.reduce((s, r) => ({ kcal: s.kcal + r.macros.kcal, protein: s.protein + r.macros.protein,
    carbs: s.carbs + r.macros.carbs, fat: s.fat + r.macros.fat }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
  return { wish: "x", slot: "meal-3", items, totals, target, flagged: [], fitsTarget: fitsTarget(totals, target), fitNote: null };
};

describe("Eats safety, protein protection & wish negation", () => {
  it("skips catalog twins, drops unverified sides, and re-checks verdicts at final grams", async () => {
    const riceTwin = food(F.rice.name, [130, 2.7, 28, 0.3], { prefStatus: null });
    const searchRice = async (_u: string, q: string, limit: number) =>
      [...(q === F.rice.name ? [riceTwin] : []), ...ALL.filter((h) => h.name === q)].slice(0, limit);
    const composed = await compose(F.chicken.name, "dinner", { search: searchRice });
    expect(composed.items.find((i) => i.name === F.rice.name)?.foodRefId).toBe(F.rice.foodRefId);
    expect(composed.items.some((i) => i.foodRefId === riceTwin.foodRefId)).toBe(false);
    const chTwin = food(F.chicken.name, [165, 31, 0, 3.6], { prefStatus: null });
    expect((await compose(F.chicken.name, "dinner", { search: async (_u, q) =>
      q === F.chicken.name ? [chTwin] : ALL.filter((h) => h.name === q) })).items).toEqual([]);
    expect([isEatsRow(F.rice, F.rice.name), isEatsRow({ ...F.rice, name: "Rice, brown, cooked" }, F.rice.name),
      isEatsRow({ ...F.rice, prefStatus: null }, F.rice.name)]).toEqual([true, false, false]);
    const butter = food("Almond butter", [614, 21, 19, 56], { allergenTags: null });
    const foods = [F.yogurt, F.oats, F.blueberries, butter];
    const nutty = await composeTemplateMeal("u1", { wish: "x", slot: "meal-1", target: FIVE_MEAL,
      anchorProtein: F.yogurt.name, mealType: "breakfast", mealClock: "07:30", rotation: 0 },
    { avoid_allergens: ["tree nuts"], avoid_food_ref_ids: [], banned_categories: [] },
    { searchFoods: searchOver(foods), eatsNames: async () => foods.map((h) => h.name) });
    expect(names(nutty)).not.toContain(butter.name);
    const compSearch = vi.fn(async (_u: string, q: string, limit: number) => (q === F.rice.name ? [riceTwin, F.rice] : []).slice(0, limit));
    const comp = await pickComplement("u1", "carbs", [F.rice.name], new Set(), new Set(["protein"]),
      OPEN_PROFILE, { searchFoods: compSearch } as never, true);
    expect(comp?.foodRefId).toBe(F.rice.foodRefId);
    expect(compSearch.mock.calls[0][2]).toBeGreaterThan(1);
    vi.mocked(checkItem).mockClear();
    const checked = await verdictsAt(meal([item(F.chicken, 140), item(F.rice, 180)], FIVE_MEAL), "u1",
      { searchFoods: searchOver([F.chicken]), profile: OPEN_PROFILE });
    expect(vi.mocked(checkItem).mock.calls.map(([i]) => i.grams)).toEqual([140]);
    expect(checked.items.map((i) => i.verdict)).toEqual(["allowed", "unverified"]);
  });

  it("protects protein anchors, bounds snap, sizes eggs toward aim, and resizes milk", () => {
    const b1 = meal([item(F.chicken, 113, "anchor"), item(F.oil, 10, "fat")], { kcal: 230, protein: 35, carbs: 0, fat: 9 });
    const f1 = fitNamedMealPortions(b1);
    expect([b1.fitsTarget, f1.fitsTarget, f1.items[0].grams]).toEqual([false, true, 113]);
    expect(f1.items[1].grams).toBeLessThan(10);
    const t2 = { kcal: 500, protein: 42, carbs: 70, fat: 6 };
    const sized = sizeWithinBands([item(F.chicken, 0, "anchor"), item(F.rice, 0, "starch"), item(F.oil, 0, "fat")], t2, [113, 250, 5]);
    expect(sized[0].grams).toBeGreaterThanOrEqual(110);
    expect(sized.reduce((s, r) => s + r.macros.protein, 0)).toBeGreaterThanOrEqual(t2.protein * 0.9);
    const f3 = fitNamedMealPortions(meal([item(F.chicken, 129, "anchor"), item(F.rice, 180, "starch"), item(F.oil, 8, "fat")],
      { kcal: 520, protein: 45, carbs: 55, fat: 9 }));
    expect([f3.items[0].grams, f3.fitsTarget]).toEqual([129, false]);
    expect([snap(37.4, 37.5, 80, 1), snap(81, 37.5, 80, 1), snap(162, 150, 175, 50), snap(160, 151, 160, 50)])
      .toEqual([38, 80, 150, 160]);
    const eggs = portionBand("Eggs, whole, cooked", "anchor");
    expect([stepTowardAim(115, 110, 140, eggs, { from: 110, aim: 140 }),
      stepTowardAim(135, 110, 140, eggs, { from: 140, aim: 110 })]).toEqual([150, 100]);
    const sizedEggs = sizeWithinBands([item(F.eggs, 0, "anchor"), item(F.toast, 0, "starch")],
      { kcal: 260, protein: 140 * 0.126 + 0.4 * 12.4, carbs: 20, fat: 12 }, [110, 40]);
    expect(sizedEggs[0].grams % 50).toBe(0);
    expect(sizedEggs[0].grams).toBeGreaterThanOrEqual(150);
    const milk = food("Milk, reduced fat, 2%", [50, 3.3, 4.8, 2]);
    expect([isUnitCount(bandOf(item(F.eggs, 100, "anchor"))), isUnitCount(bandOf(item(milk, 250))),
      isUnitCount(portionBand("Egg whites", "anchor"))]).toEqual([true, false, false]);
    const fm = fitNamedMealPortions(meal([item(milk, 250)], { kcal: 80, protein: 5.3, carbs: 7.7, fat: 3.2 }));
    expect(fm.fitsTarget).toBe(true); expect(fm.items[0].grams).toBeLessThan(250);
  });

  it("handles wish negation, untimed slots, bands, families, water sips, and skip card copy", async () => {
    expect(splitWish("salmon, no banana")).toEqual({ positive: "salmon,", negated: ["banana"] });
    expect([splitWish("dinner without chicken, with rice").negated, splitWish("dairy-free breakfast").negated,
      wishTerms("salmon, no banana"), wishTerms("chicken without rice")])
      .toEqual([["chicken"], ["dairy"], ["salmon"], ["chicken"]]);
    expect([stem("blueberries"), stem("tomatoes"), stem("apples"), stem("bass"), stem("pies")])
      .toEqual(["blueberry", "tomato", "apple", "bass", "pie"]);
    for (const [name, wish, want] of [
      ["Bananas, raw", "no banana", true], ["Licorice", "no rice", false], ["Blueberries, raw", "yogurt, no blueberry", true],
      ["Blueberry, raw", "yogurt, no blueberries", true], ["Blueberries, raw", "no berries", true],
      ["Strawberries, raw", "no berries", true], ["Apple, raw", "no apples", true], ["Graham crackers", "no ham", false],
      ["Eggs, whole", "dont eat eggs", true], ["Chicken breast", "do not add chicken", true],
    ] as const) expect(refusedBy(name, splitWish(wish).negated)).toBe(want);
    const dont = splitWish("salmon dinner, don't want bananas");
    expect(refusedBy("Banana, raw", dont.negated)).toBe(true); expect(dont.positive).not.toContain("banana");
    expect(names(await compose(F.yogurt.name, "breakfast", { userWish: "yogurt, no banana" }))).not.toContain(F.banana.name);
    expect(names(await compose(F.yogurt.name, "breakfast", { userWish: "yogurt with banana" }))).toContain(F.banana.name);
    expect(orderAnchors([F.chicken.name, F.salmon.name, F.steak.name], "dinner", "without chicken")).not.toContain(F.chicken.name);
    expect(anchorSuitability(F.eggs.name, "dinner", "no eggs")).toBe(anchorSuitability(F.eggs.name, "dinner", null));
    expect(anchorSuitability(F.eggs.name, "dinner", "eggs please")).toBe(2);
    expect((await compose(F.chicken.name, "dinner", { userWish: "no chicken" })).items).toEqual([]);

    expect([isUntimed(mealTypeAt(null), null), isUntimed(mealTypeAt("23:30"), "23:30")]).toEqual([true, false]);
    expect([anchorSuitability(F.scallopsBay.name, "other", null, true), anchorSuitability(F.eggs.name, "other", null, true),
      anchorSuitability(F.scallopsBay.name, "other", "scallops please", true)]).toEqual([1, 2, 2]);
    expect(orderAnchors([F.scallopsBay.name, F.scallopsSea.name, F.eggs.name], "other", null, true)[0]).toBe(F.eggs.name);
    expect([templateOf("other", true, ["breakfast", "lunch", "snack"]), templateOf("other", true, ["lunch", "dinner"]),
      templateOf("other")]).toEqual(["breakfast", "main", "main"]);
    expect(familyKey("Bass, striped, cooked")).toBe("bass");
    expect(familyKey(F.scallopsSea.name)).toBe(familyKey(F.scallopsBay.name));
    expect([sidePartOf("Cheese, cheddar"), sidePartOf("Cream cheese"), sidePartOf("Cottage cheese, lowfat")])
      .toEqual(["fat", "fat", null]);
    for (const [clock, type] of [["10:29", "breakfast"], ["10:30", "lunch"], ["14:59", "lunch"],
      ["15:00", "snack"], ["17:00", "dinner"], ["22:00", "dinner"], ["22:01", "other"]] as const) {
      expect(mealTypeAt(clock)).toBe(type);
    }
    const timeOfDay = () => "8:00 PM";
    expect([await resolveMealClock("meal-1", { slotClock: async () => "07:30", timeOfDay }),
      await resolveMealClock("meal-1", { slotClock: async () => null, timeOfDay }),
      await resolveMealClock("meal-1", { timeOfDay }), await resolveMealClock(undefined, { timeOfDay })])
      .toEqual(["07:30", null, null, "20:00"]);
    expect([0, 20, 119, 120, 500, 600].map(wholeCups)).toEqual([0, 0, 0, 1, 2, 3]);
    const sip = await logWater.ground({ kind: "log_water", ml: 100 } as never, {} as never);
    expect(sip.action).toBeUndefined(); expect(sip.clarifications[0]).toMatch(/under half a cup/);
    expect(logWater.fastPath!.candidate({ ml: 100 } as never, "2026-10-03")).toBeNull();
    expect(logWater.card.title({ kind: "log_water", ml: 500 } as never)).toBe("Logged 2 cups (16 oz) of water");
    const act = { kind: "skip_slot", date: "2026-10-03", slot: "meal-5", actionId: "a", flagged: [] } as const;
    expect([skipSlot.card.title(act as never), restoreSlot.card.title({ ...act, kind: "restore_slot" } as never)])
      .toEqual(["Skipped meal 5 on Sat, Oct 3", "Brought back meal 5 on Sat, Oct 3"]);
    const ex = ACTION_PROMPTS.skip_slot.example!.lines({ today: "2026-10-03" }).join("\n");
    expect(ex).toContain('"name": "quick_replies"'); expect(ex).toContain("Skip and rebalance");
  });
});

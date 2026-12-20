import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/ai/typesafe", () => ({ systemOne: vi.fn(async () => null) }));
import type { ComposedMeal } from "@/lib/coach/compose";
import { composeTemplateMeal } from "@/lib/coach/compose-template";
import { familyKey } from "@/lib/coach/meal-pairings";
import { clockLabel, mealTypeAt } from "@/lib/coach/meal-type";
import { portionBand } from "@/lib/coach/portion-bands";
import { suggestOptions } from "@/lib/coach/suggest";
import { orderAnchors } from "@/lib/coach/suggest-anchors";
import { F, FIVE_MEAL, food, OPEN_PROFILE, searchOver, suggestPorts, THREE_MEAL } from "@/tests/coach/meal-template-fixtures";

const [ALL, VEG] = [Object.values(F), [F.broccoli.name, F.asparagus.name, F.spinach.name]];
const names = (m: ComposedMeal) => m.items.map((i) => i.name);
const compose = (anchor: string, target: typeof FIVE_MEAL, mealType: "breakfast" | "dinner", foods = ALL, rotation = 0) =>
  composeTemplateMeal("u1", { wish: anchor, slot: "meal-3", target, anchorProtein: anchor, mealType,
    mealClock: mealType === "breakfast" ? "07:30" : "19:00", rotation }, OPEN_PROFILE,
  { searchFoods: searchOver(foods), eatsNames: async () => foods.map((h) => h.name) });

describe("meal templates (2026-10-03)", () => {
  it.each([
    ["07:30", "breakfast"], ["7:30 AM", "breakfast"], ["04:00", "breakfast"], ["10:29", "breakfast"],
    ["10:30", "lunch"], ["12:00", "lunch"], ["15:30", "snack"], ["19:00", "dinner"],
    ["7:00 pm", "dinner"], ["22:30", "other"], ["03:00", "other"], [null, "other"], ["soon", "other"],
  ] as const)("mealTypeAt(%s) -> %s", (clock, type) => expect(mealTypeAt(clock)).toBe(type));

  it("pairs sides by meal type, rotates fillers, handles missing veg, and enforces allergens", async () => {
    expect(mealTypeAt("07:30", "snack")).toBe("snack");
    expect(clockLabel("7:05 PM")).toBe("19:05"); expect(clockLabel("12:15 AM")).toBe("00:15");
    const scallops = await compose(F.scallopsSea.name, FIVE_MEAL, "dinner");
    expect(names(scallops)).toContain(F.rice.name); expect(names(scallops).some((n) => VEG.includes(n))).toBe(true);
    expect(names(scallops)).not.toContain(F.banana.name); expect(names(scallops)).not.toContain(F.blueberries.name);
    expect(scallops).toMatchObject({ fitsTarget: true, mealType: "dinner" });

    const fruitOnly = await compose(F.chicken.name, FIVE_MEAL, "dinner", [F.chicken, F.banana, F.blueberries, F.broccoli, F.oil]);
    expect(names(fruitOnly)).not.toContain(F.banana.name); expect(names(fruitOnly)).not.toContain(F.blueberries.name);

    const yog = await compose(F.yogurt.name, FIVE_MEAL, "breakfast");
    expect(names(yog).slice(1).every((n) => [F.oats.name, F.blueberries.name, F.banana.name, F.almonds.name, F.eggs.name].includes(n))).toBe(true);
    expect(yog.fitsTarget).toBe(true);

    const starches = await Promise.all([0, 1, 2].map(async (r) => names(await compose(F.chicken.name, FIVE_MEAL, "dinner", ALL, r))[1]));
    expect(new Set(starches).size).toBeGreaterThan(1);

    const noVeg = ALL.filter((h) => !VEG.includes(h.name));
    const plain = await compose(F.chicken.name, FIVE_MEAL, "dinner", noVeg);
    expect(plain.items.length).toBeGreaterThan(1); expect(plain.fitsTarget).toBe(true);
    expect(plain.items.every((i) => noVeg.some((h) => h.name === i.name))).toBe(true);

    const bread = food("Bread, white", [266, 8.9, 49, 3.3], { allergenTags: ["gluten"] });
    const foods = [F.eggs, bread, F.spinach, F.blueberries, F.yogurt, F.avocado];
    const gf = await composeTemplateMeal("u1", { wish: "x", slot: "meal-1", target: FIVE_MEAL, anchorProtein: F.eggs.name,
      mealType: "breakfast", mealClock: "07:30", rotation: 0 }, { avoid_allergens: ["gluten"], avoid_food_ref_ids: [], banned_categories: [] },
    { searchFoods: searchOver(foods), eatsNames: async () => foods.map((h) => h.name) });
    expect(names(gf)).not.toContain(bread.name);
  });

  it("orders anchors by meal/family and gives distinct realistic 3- and 5-meal cards", async () => {
    const anchors = [F.scallopsBay, F.scallopsSea, F.chicken, F.cod, F.steak, F.eggs, F.yogurt].map((h) => h.name);
    const bf = orderAnchors(anchors, "breakfast", "High protein");
    expect(bf.slice(0, 2)).toEqual([F.eggs.name, F.yogurt.name]);
    for (const s of [F.scallopsSea.name, F.steak.name, F.cod.name]) expect(bf).not.toContain(s);
    expect(orderAnchors(anchors, "breakfast", "scallops please")[0]).toBe(F.scallopsBay.name);
    expect(familyKey(F.scallopsSea.name)).toBe(familyKey(F.scallopsBay.name));
    expect(orderAnchors([F.scallopsBay.name, F.scallopsSea.name, F.chicken.name], "dinner", null))
      .toEqual([F.scallopsBay.name, F.chicken.name, F.scallopsSea.name]);

    const bfCards = await suggestOptions({ kind: "meal", count: 3, slot: "meal-1", wish: "High protein" },
      suggestPorts({ target: FIVE_MEAL, clock: "07:30" }));
    expect(bfCards.some((c) => [F.eggs.name, F.yogurt.name].includes(c.items[0].name))).toBe(true);
    for (const c of bfCards) {
      expect(names(c).some((n) => /scallops|beef|cod/i.test(n))).toBe(false);
      expect(c).toMatchObject({ mealType: "breakfast", fitsTarget: true });
    }
    for (const target of [FIVE_MEAL, THREE_MEAL]) {
      const cards = await suggestOptions({ kind: "meal", count: 3, slot: "meal-3" }, suggestPorts({ target, clock: "19:00" }));
      expect(cards).toHaveLength(3);
      expect(new Set(cards.map((c) => familyKey(c.items[0].name))).size).toBe(3);
      for (const c of cards) {
        expect(c.fitsTarget).toBe(true); expect(names(c).some((n) => VEG.includes(n))).toBe(true);
        for (const i of c.items) expect(i.grams).toBeLessThanOrEqual(portionBand(i.name, i.part ?? "anchor").max);
        expect(c.items[0].grams).toBeLessThanOrEqual(250);
        const veg = c.items.find((i) => VEG.includes(i.name))!;
        expect(veg.grams).toBeGreaterThanOrEqual(75); expect(veg.grams).toBeLessThanOrEqual(200);
      }
      const eggs = (await compose(F.eggs.name, target, "breakfast")).items.find((i) => i.name === F.eggs.name)!;
      expect(eggs.grams % 50).toBe(0); expect(eggs.grams).toBeLessThanOrEqual(200);
    }
    const big = await compose(F.scallopsSea.name, THREE_MEAL, "dinner");
    expect(big.items[0].grams).toBeLessThanOrEqual(250); expect(big.items.length).toBeGreaterThanOrEqual(4); expect(big.fitsTarget).toBe(true);
  });
});

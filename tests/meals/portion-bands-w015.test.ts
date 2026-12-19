// W015 (A013, A017): fat/cheese bands apply only by head noun, never substring.
import { describe, expect, it } from "vitest";
import { portionBand, sidePartOf } from "@/lib/coach/portion-bands";
import type { Food } from "@/lib/foods";
import { partsOf } from "@/lib/meals/parts";
import { sizePlate, totalOf } from "@/lib/meals/size";
import { makeFood } from "./_helpers";
const food = (n: string, role: Food["role"], p: Food["perUnit"]) => makeFood(n, n, role, p, { unit: "oz" });
describe("W015: oil, mayo, and cheese bands by head noun", () => {
  it("keeps anchor bands for oil-packed fish/mayo mentions and oil/cheese bands for real fats", () => {
    const anchor = portionBand("Chicken breast, roasted", "anchor"), unnamed = portionBand("Unnamed dish", "anchor");
    const tuna = food("Tuna, canned in oil, light", "protein", { protein: 8.25, carbs: 0, fat: 2.3 });
    const rice = food("White rice, cooked", "carb", { protein: 0.6, carbs: 6.3, fat: 0.1 });
    const rows = sizePlate([{ food: tuna, part: "anchor" }, { food: rice, part: "starch" }],
      { kcal: 600, protein: 45, carbs: 60, fat: 15 })!;
    expect([["Tuna, canned in oil, light", "Sardines, canned in oil"].every((n) =>
      JSON.stringify(portionBand(n, "anchor")) === JSON.stringify(anchor)),
    rows.find((r) => r.food === tuna)!.qty >= 3, totalOf(rows).protein > 12,
    ["Olive oil", "Oil, olive", "Coconut oil", "Ghee", "Lard", "Butter", "Butter, salted"]
      .every((n) => portionBand(n, "fat").max === 15),
    portionBand("Avocado oil mayo, Primal Kitchen", "fat").max <= 30,
    ["McDONALD'S, McCHICKEN Sandwich (without mayonnaise)", "Tuna salad with mayonnaise", "Chicken sandwich, mayo"]
      .every((n) => JSON.stringify(portionBand(n, "anchor")) === JSON.stringify(unnamed)),
    ["Cheddar cheese", "Cheese, cheddar", "Cream cheese", "String cheese", "Goat cheese"]
      .every((n) => { const b = portionBand(n, "fat"); return b.min === 15 && b.max === 60; }),
    ([["Macaroni and cheese", "starch"], ["Pizza, cheese", "anchor"], ["Burrito, bean and cheese", "anchor"],
      ["Enchilada, cheese", "anchor"], ["Omelet, cheese", "anchor"], ["Nachos with cheese", "starch"],
      ["Dumplings, potato & cheese (pierogi)", "starch"], ["Blue cheese dressing", "fat"]] as const)
      .every(([n, part]) => JSON.stringify(portionBand(n, part)) === JSON.stringify(portionBand("Unnamed dish", part))),
    ["Macaroni and cheese", "Pizza, cheese", "Burrito, bean and cheese", "Enchilada, cheese", "Nachos with cheese"]
      .every((n) => sidePartOf(n) !== "fat"),
    partsOf(food("Macaroni and cheese", "carb", { protein: 1.9, carbs: 6.5, fat: 1.4 })),
    ["Cheddar cheese", "Cream cheese", "Olive oil", "Butter"].every((n) => sidePartOf(n) === "fat")])
      .toEqual([true, true, true, true, true, true, true, true, true, ["starch"], true]);
  });
});

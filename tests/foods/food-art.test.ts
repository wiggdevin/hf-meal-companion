import { existsSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dbFood, FOOD_DB } from "@/lib/food-db";
import { foodArt } from "@/lib/foods/food-art";
import { STARTERS } from "@/lib/foods/starter";

const art = (id: string) => `/food-art/${id}.webp`;

describe("foodArt", () => {
  it("shows every starter food with its own picture, and names only pictures the app has", () => {
    for (const { id } of STARTERS) expect(foodArt(dbFood(id)!.name), id).toBe(art(id));
    const shown = new Set(FOOD_DB.flatMap((f) => foodArt(f.name) ?? []));
    for (const path of shown) expect(existsSync(`public${path}`), path).toBe(true);
    const files = readdirSync("public/food-art").filter((f) => f.endsWith(".webp")).map((f) => `/food-art/${f}`);
    expect([...shown].sort()).toEqual(files.sort());
  });
  it("reads the words a shopper writes", () => {
    for (const [name, id] of [["Bananas", "banana"], [" CHICKEN  breast ", "chicken-breast-roasted"], ["Eggs", "egg-whole-large"],
      ["Sweet potatoes", "sweet-potato-baked"], ["Potatoes", "potato-baked-with-skin"], ["Blueberry", "blueberries"], ["Rolled oats", "oatmeal-cooked"],
      ["Liquid egg whites", "egg-white"], ["Canned tuna", "tuna-canned-in-water-light"]]) expect(foodArt(name), name).toBe(art(id));
  });
  it("gives no picture to a food that only has another food's word in its name", () => {
    for (const name of ["Banana bread", "Sweet potato fries", "Egg noodles", "Eggplant", "Salmon-shaped crackers", "Butter lettuce", "Butternut squash",
      "Almond milk", "Almond butter", "Apple juice", "Rice cakes", "Rice vinegar", "Oat milk", "Chicken nuggets", "Chicken thigh, roasted", "Tuna salad",
      "Black bean burger", "Chickpea pasta", "Potato chips", "Avocado toast", "Peanut butter cups", "Kale", "", "  "]) expect(foodArt(name), name).toBeNull();
  });
  it.each([["Egg, white, raw", "egg-whole-large"], ["Rice, brown, long-grain", "white-rice-cooked"]])(
    "never shows %s as another kind of the food", (name, other) => { expect(foodArt(name)).not.toBe(art(other)); });
});

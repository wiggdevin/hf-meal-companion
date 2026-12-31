// A plate's name is what a person would call the dish, with every named food on the plate.
import { describe, expect, it } from "vitest";
import { STARTERS, starterFood } from "@/lib/foods/starter";
import { planDay } from "@/lib/meals/day";
import type { Part } from "@/lib/meals/parts";
import { plateName, tellApart } from "@/lib/meals/plate-name";
import type { TemplateKey } from "@/lib/meals/templates";
import { datesFrom, makeSlots } from "./_helpers";

type Plate = Partial<Record<Part, string>>;
const name = (template: TemplateKey, plate: Plate) => plateName(Object.entries(plate).map(([part, food]) => ({ part: part as Part, food: { name: food! } })), template);

describe("plate names", () => {
  it.each<[TemplateKey, Plate, string]>([
    ["main", { anchor: "Chicken breast, roasted", starch: "White rice, cooked", veg: "Broccoli, cooked", fat: "Olive oil" }, "Chicken and rice bowl with broccoli"],
    ["main", { anchor: "Turkey breast, roasted", starch: "Brown rice, cooked", veg: "Green beans, cooked", fat: "Avocado" }, "Turkey and brown rice bowl with green beans"],
    ["main", { anchor: "Ground beef 90/10, cooked", starch: "Corn tortilla", veg: "Bell pepper, red", fat: "Avocado" }, "Ground beef tacos with bell pepper and avocado"],
    ["main", { anchor: "Lentils, cooked", starch: "Quinoa, cooked", veg: "Spinach, cooked" }, "Lentil and quinoa bowl with spinach"],
    ["main", { anchor: "Tuna, canned in water, light", starch: "Whole wheat bread", veg: "Spinach, cooked", fat: "Avocado" }, "Tuna sandwich with spinach and avocado"],
    ["main", { anchor: "Salmon, wild sockeye, cooked", starch: "Sweet potato, baked", veg: "Broccoli, cooked", fat: "Butter" }, "Salmon with sweet potato and broccoli"],
    ["main", { anchor: "Chicken breast, roasted", starch: "Rice noodles, cooked", veg: "Broccoli, cooked" }, "Chicken breast with rice noodles and broccoli"],
    ["breakfast", { anchor: "Egg, whole, large", starch: "Whole wheat bread", veg: "Spinach, cooked", fat: "Avocado", protein: "Egg white" }, "Eggs on toast with spinach and avocado"],
    ["main", { anchor: "Chicken thigh with skin, roasted", starch: "White rice, cooked", veg: "Brussels sprouts, cooked" }, "Chicken thigh and rice bowl with Brussels sprouts"],
    ["main", { anchor: "Chicken breast, roasted", starch: "Tortilla chips", fat: "Avocado" }, "Chicken breast with tortilla chips and avocado"],
    ["main", { anchor: "Tuna, canned in water, light", starch: "Rice crackers", veg: "Cucumber" }, "Tuna with rice crackers and cucumber"],
    ["main", { anchor: "Whey protein powder", starch: "White rice, cooked" }, "Protein shake with rice"],
    ["main", { anchor: "Bison, ground, cooked", starch: "Flour tortillas", veg: "Chinese broccoli, cooked" }, "Bison with flour tortillas and Chinese broccoli"],
    ["main", { anchor: "Slow cooked shoulder of lamb", starch: "Whole grain basmati rice", veg: "Roasted mediterranean vegetables" }, "Slow cooked shoulder of lamb and whole grain basmati rice bowl"],
    ["breakfast", { anchor: "Greek yogurt, plain nonfat", starch: "Oatmeal cookie", fat: "Almonds" }, "Greek yogurt with oatmeal cookie and almonds"],
    ["breakfast", { anchor: "Egg, whole, large", starch: "French toast", veg: "Spinach, cooked" }, "Eggs with French toast and spinach"],
    ["breakfast", { anchor: "Egg, whole, large", starch: "Whole wheat bread", veg: "Spinach, cooked", fat: "Avocado", protein: "Smoked salmon" }, "Eggs on toast with smoked salmon and spinach"],
    ["breakfast", { anchor: "Egg, whole, large", fruit: "Blueberries", protein: "Greek yogurt, plain nonfat" }, "Eggs and Greek yogurt with blueberries"],
    ["breakfast", { anchor: "Greek yogurt, plain nonfat", starch: "Oatmeal, cooked", fruit: "Banana", fat: "Almonds" }, "Yogurt oatmeal bowl with banana and almonds"],
    ["breakfast", { anchor: "Whey protein powder", starch: "Oatmeal, cooked", fruit: "Banana", fat: "Peanut butter" }, "Protein oatmeal with banana and peanut butter"],
    ["breakfast", { anchor: "Greek yogurt, plain nonfat", starch: "Oat bread", fruit: "Banana" }, "Greek yogurt with banana and oat bread"],
    ["breakfast", { anchor: "Greek yogurt, plain nonfat", starch: "Rice porridge, cooked", fruit: "Banana" }, "Greek yogurt with banana and rice porridge"],
    ["snack", { anchor: "Whey protein powder", fruit: "Blueberries", fat: "Almonds" }, "Protein shake with blueberries and almonds"],
    ["snack", { fruit: "Apple, with skin", fat: "Peanut butter" }, "Apple with peanut butter"],
    ["snack", {}, "Meal"],
  ])("%s: %o is %s", (template, plate, said) => { expect(name(template, plate)).toBe(said); });

  it.each([
    ["Pea protein powder", "Whey protein powder", "Pea"], ["Ground beef, lean", "Ground beef", "lean"], ["Ground beef 80/20, cooked", "Ground beef 90/10, cooked", "80/20"],
    ["Chicken thigh without skin, roasted", "Chicken thigh with skin, roasted", "without skin"], ["Ground beef", "Ground beef, lean", ""],
  ])("tells %s from %s", (food, other, said) => { expect(tellApart(food, other)).toBe(said); });

  it("stays short enough for a card and shows no catalog wording, for every starter food over 60 dates", () => {
    const foods = STARTERS.map((s) => starterFood(s.id, "eats")), slots = makeSlots(["08:00", "12:00", "15:30", "19:00"], { kcal: 550, protein: 37.5, carbs: 60, fat: 17.5 });
    for (const date of datesFrom("2027-01-01", 60)) for (const { plate } of planDay(date, slots, foods).plates) {
      expect(plate.name.length).toBeLessThanOrEqual(56);
      expect(plate.name).not.toMatch(/\d|,|powder|\begg\b(?! white| and| tacos)|\bgreek\b/);
    }
  });
});

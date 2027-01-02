import { describe, expect, it } from "vitest";
import { quickRotation } from "@/lib/recipes-hub/quick-rotation";
import type { PlannedPart } from "@/lib/shopping/week/foods";
import { quickMeals } from "@/lib/shopping/week/quick-meals";
import { routineBasket } from "@/lib/shopping/week/routine";

const part = (name: string, mealKey: string, rest?: Partial<PlannedPart>): PlannedPart => ({
  name, mealKey, mark: null, role: null, unit: "g", grams: 500, qty: 500, ...rest,
});
const week = { avoid: ["Beans"], metric: true, pantry: [{ name: "Broccoli", cooked: false, fresh: true, grams: 620 }] };

describe("seven-day shopping preview", () => {
  it("combines quantities, shows stocked foods and estimates only the remaining basket", () => {
    const result = routineBasket([part("Chicken breast", "meal1"), part("Chicken breast", "meal2"), part("Broccoli", "meal1")], week);
    expect(result).toMatchObject({ needed: 1, partial: false, average: { foods: 1, priced: 1 } });
    expect(result.average.total).toBeGreaterThan(0);
    expect(result.foods.find((x) => x.name === "Chicken breast")).toMatchObject({ amount: "About 1 kg", meals: 2 });
    expect(result.foods.find((x) => x.name === "Broccoli")?.inKitchen).toBe(true);
  });
  it("leaves out Avoids, entire unchecked meals and blocked recipes, even their other ingredients", () => {
    const result = routineBasket([part("Beans", "meal1"), part("Carrots", "meal1"), part("Chicken breast", "meal2"),
      part("Broccoli", "meal2", { mark: { verdict: "unknown", reason: "Can't verify" } }),
      part("Chicken breast", "meal3", { dropped: true }), part("Spinach", "meal3"),
      part("Fish", "meal4", { mark: { verdict: "blocked", reason: "No" } })], week);
    expect(result).toMatchObject({ needed: 0, partial: true, foods: [] });
  });
  it("doesn't invent missing prices", () => {
    const result = routineBasket([part("Unlisted food", "meal1")], week);
    expect(result.average).toMatchObject({ priced: 0, unpriced: ["Unlisted food"] });
  });
});

it("rotates checked, quick published dishes by date and never falls back to an unsafe option", () => {
  const one = { publicationState: "published" as const, eligibility: { status: "eligible" as const, reasons: [] }, totalMinutes: 20 };
  const two = { ...one, totalMinutes: 5 };
  const three = { ...one, totalMinutes: 6 };
  const list = [one, two, three, { ...one, totalMinutes: 21 }, { ...one, totalMinutes: null }, { ...one, publicationState: "withdrawn" as const },
    { ...one, eligibility: { status: "unknown" as const, reasons: [] } }];
  const checked = (r: typeof list[number]) => r !== three;
  const a = quickRotation(list, "2026-12-31", checked), b = quickRotation(list, "2027-01-01", checked);
  expect(a).toHaveLength(2);
  expect(a).toEqual(expect.arrayContaining([one, two]));
  expect(b).toEqual([...a].reverse());
  expect(quickRotation(list, "2027-01-01", () => false)).toEqual([]);
});

describe("ways to cook cleared meals", () => {
  const of = { localDate: "2027-01-01", slotId: "meal-2", ingredientSeq: 1, recipeId: null, recipeRevisionId: null };
  const meal = ["Chicken breast", "Brown rice", "Avocado"].map((name) => part(name, "a", { of }));
  it("rotates techniques without adding foods or changing checked portions", () => {
    const tomorrow = meal.map((p) => ({ ...p, mealKey: "b", of: { ...of, localDate: "2027-01-02" } }));
    const [a, b] = quickMeals(routineBasket([...meal, ...tomorrow], week).cleared);
    expect(a.afterPreparing().title).not.toBe(b.afterPreparing().title);
    expect(a.ingredients).toEqual(["500 g · Chicken breast", "500 g · Brown rice", "500 g · Avocado"]);
    expect(b.ingredients).toEqual(a.ingredients);
    expect([...a.afterPreparing().steps, ...b.afterPreparing().steps].join(" ")).not.toMatch(/oil|salt|sauce/);
    expect(quickMeals(["Greek yogurt", "Blueberries", "Walnuts"].map((n) => part(n, "c", { of })))[0].afterPreparing().minutes).toBe(5);
  });
  it("skips raw, unverified, avoided, mixed or shared recipe meals", () => {
    for (const extra of [part("Beans", "a", { of }), part("Broccoli", "a", { of, dropped: true }),
      part("Broccoli", "a", { of, mark: { verdict: "unknown", reason: "pending" } }),
      part("Broccoli", "a", { of: { ...of, recipeId: "x" } }), part("Mystery", "a", { of })])
      expect(quickMeals(routineBasket([...meal, extra], week).cleared)).toEqual([]);
    expect(quickMeals([part("Chicken, raw", "a", { of }), meal[1]])).toEqual([]);
  });
});

it("varies directions for checked foods by their saved roles even with non-English names", () => {
  const plates = ["2027-01-04", "2027-01-05", "2027-01-06"].flatMap(localDate => {
    const of = { localDate, slotId: "meal-2", ingredientSeq: 1, recipeId: null, recipeRevisionId: null };
    return [part("Lentejas cocidas", localDate, { of, role: "protein" }),
      part("Arroz integral", localDate, { of, role: "carb" }), part("Aceite de oliva", localDate, { of, role: "fat" })];
  });
  const ideas = quickMeals(plates);
  expect(new Set(ideas.map(i => i.afterPreparing().title)).size).toBe(3);
  for (const idea of ideas) {
    expect(idea.ingredients).toEqual(["500 g · Lentejas cocidas", "500 g · Arroz integral", "500 g · Aceite de oliva"]);
    expect(idea.afterPreparing().steps.join(" ")).toContain("protein");
  }
});

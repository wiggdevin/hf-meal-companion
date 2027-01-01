import { describe, expect, it } from "vitest";
import { quickRotation } from "@/lib/recipes-hub/quick-rotation";
import type { PlannedPart } from "@/lib/shopping/week/foods";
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

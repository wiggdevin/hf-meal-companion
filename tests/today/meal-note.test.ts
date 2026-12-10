import { describe, expect, it } from "vitest";
import { mealNote } from "@/lib/today/meal-note";

const meal = { kcal: 541, protein: 52, carbs: 56, fat: 13 };
const targets = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };
const consumed = { kcal: 400, protein: 20, carbs: 40, fat: 10 };

describe("the meal card's note", () => {
  it("says where the meal leaves the day, from the card's own numbers", () => {
    expect(mealNote(meal, { consumed, targets }, false)).toEqual({ type: "note", eyebrow: "In your day",
      text: "Covers 35% of today's protein. After it, about 1,059 kcal are left for today." });
  });
  it("says when the meal takes the day over target", () => {
    expect(mealNote(meal, { consumed: { ...consumed, kcal: 1700 }, targets }, false)?.text)
      .toContain("today is about 241 kcal over target.");
  });
  it("is absent for an eaten meal, a day with no targets, or an empty plate", () => {
    expect(mealNote(meal, { consumed, targets }, true)).toBeNull();
    expect(mealNote(meal, { consumed, targets: null }, false)).toBeNull();
    expect(mealNote({ kcal: 0, protein: 0, carbs: 0, fat: 0 }, { consumed, targets }, false)).toBeNull();
  });
  it("is absent on a partly measured day or when the slot already has its own log", () => {
    expect(mealNote(meal, { consumed, targets, partial: true }, false)).toBeNull();
    expect(mealNote(meal, { consumed, targets, loggedSlots: ["meal-2"] }, false, "meal-2")).toBeNull();
    expect(mealNote(meal, { consumed, targets, loggedSlots: ["meal-1"] }, false, "meal-2")).not.toBeNull();
  });
});

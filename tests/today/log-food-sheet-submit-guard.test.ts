import { describe, expect, it } from "vitest";
import { canConfirmPortion, canSaveMeal } from "@/components/LogFoodSheet";

describe("LogFoodSheet submit guards", () => {
  it.each([
    [140, "f1", false, true], [140, "f1", true, false],
    [0, "f1", false, false], [140, null, false, false],
  ])("canConfirmPortion(%s, %s, %s) === %s", (grams, ref, busy, expected) => {
    expect(canConfirmPortion(grams, ref, busy)).toBe(expected);
  });

  it.each([
    [2, false, true], [2, true, false], [0, false, false],
  ])("canSaveMeal(%s, %s) === %s", (count, busy, expected) => {
    expect(canSaveMeal(count, busy)).toBe(expected);
  });
});

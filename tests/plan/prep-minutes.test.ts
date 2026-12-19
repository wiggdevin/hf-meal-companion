import { describe, expect, it } from "vitest";
import { componentMinutes, plateMinutes, UNKNOWN_MINUTES } from "@/lib/plan/prep-minutes";

describe("prep minutes (curated component table)", () => {
  it.each([
    ["Greek yogurt, plain, nonfat", 1], ["Banana", 1], ["Almonds", 0], ["Olive oil", 0], ["Bread, whole wheat", 3],
    ["Tuna, canned in water", 2], ["Eggs, whole, cooked", 8], ["Oats, rolled", 5], ["Broccoli, steamed", 7],
    ["Tofu, firm", 10], ["Salmon, Atlantic", 12], ["Chicken breast, roasted", 20], ["Rice, white, cooked", 20],
    ["Instant rice", 3], ["Sweet potato, baked", 25],
  ])("%s → %i min", (name, minutes) => expect(componentMinutes({ name })).toBe(minutes));
  it("handles unknown names, no-cook foods and plate totals", () => {
    expect([componentMinutes({ name: "Mystery casserole" }), componentMinutes({ name: "Chicken breast", noCook: true }),
      plateMinutes([{ name: "Eggs" }, { name: "Bread" }, { name: "Banana" }]),
      plateMinutes([{ name: "Greek yogurt" }, { name: "Blueberries" }])])
      .toEqual([UNKNOWN_MINUTES, 0, 10, 1]);
  });
});

import { expect, it, vi } from "vitest";
import type { Food } from "@/lib/foods";
const chicken: Food = { id: "food-1", name: "Chicken breast, roasted", role: "protein", unit: "g",
  perUnit: { protein: 0.31, carbs: 0, fat: 0.036 }, status: "eats", updatedAt: "2026-10-04" };
const shrimp: Food = { id: "food-2", name: "Shrimp", role: "protein", unit: "g",
  perUnit: { protein: 0.24, carbs: 0, fat: 0.003 }, status: "eats", updatedAt: "2026-10-04" };
vi.mock("@/lib/server/day-context", () => ({
  foodsFor: vi.fn(async () => ({ [chicken.id]: chicken, [shrimp.id]: shrimp })), userFoodRefIds: vi.fn(async () => ({})),
}));
vi.mock("@/lib/server/eligible-foods", () => ({ eligibleFoods: vi.fn(async () => ({
  eligibleRefIds: [], eligibleFoodIds: [chicken.id], eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1,
})) }));
it("composePoolPorts keeps currently eligible Eats foods and drops stale ones", async () => {
  const { composePoolPorts } = await import("@/lib/server/compose-pool-ports");
  const pool = await composePoolPorts({} as never, {} as never).pool!("u1");
  expect([Object.keys(pool), pool[chicken.id], pool[shrimp.id]]).toEqual([[chicken.id], chicken, undefined]);
});

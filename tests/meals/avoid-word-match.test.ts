/** The plan leaves out every bundled food that recipes leave out for the same Avoid name. */
import { expect, it, vi } from "vitest";
import type { Food } from "@/lib/foods";
import { livePool, openWorldInputs } from "@/lib/meals/open-world";
import { avoidedFoodDbIds } from "@/lib/server/avoid-list";
import { openSnapshot, overTheWire } from "@/tests/helpers/open-snapshot";
import { fakeDb } from "@/tests/helpers/occasion-fake-db";
import { A, eatsEvidence, worldTables } from "@/tests/helpers/world-fixtures";

vi.mock("server-only", () => ({}));
const scans = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/lib/recipe-catalog/avoid-food-db", async (orig) => {
  const actual = await orig<typeof import("@/lib/recipe-catalog/avoid-food-db")>();
  return { avoidFoodDbIds: (names: readonly string[]) => { scans.count += 1; return actual.avoidFoodDbIds(names); } };
});
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach/suggest-policy")>()), loadSuggestionEvidence: async () => eatsEvidence(),
}));
const { candidateFoods } = await import("@/lib/server/candidate-foods");

const mark = (name: string): Record<string, Food> => ({ avoid: { id: "avoid", name, role: "protein", unit: "g",
  perUnit: { protein: 0.1, carbs: 0, fat: 0.05 }, status: "avoid", updatedAt: "2026-10-06" } });

it("the server admits no bundled food that recipes leave out for that name", async () => {
  vi.stubEnv("OPEN_WORLD_ENABLED", "1"); vi.stubEnv("OPEN_WORLD_USER_IDS", "*");
  const before = await candidateFoods(fakeDb(worldTables({ world: "open" })).client, A);
  expect(before.admittedUniverseIds).toContain("tofu-firm");
  const fake = fakeDb(worldTables({ world: "open" }));
  fake.tables.food_membership_revisions.push({ user_id: A, name_norm: "firm tofu, cubed", status: "avoid", rev: 1 });
  const after = await candidateFoods(fake.client, A);
  expect(after.admittedUniverseIds.filter((id) => avoidedFoodDbIds(["firm tofu, cubed"]).includes(id))).toEqual([]);
  expect(before.admittedUniverseIds.length - after.admittedUniverseIds.length).toBeGreaterThan(0);
});

it.each(["Firm tofu", "Firm tofu, cubed"])("a device plan with %s on Avoid drops the bundled firm tofu", (name) => {
  const snapshot = overTheWire(openSnapshot());
  const open = openWorldInputs(snapshot, {}, {});
  expect(Object.keys(open.foods)).toContain("universe:tofu-firm");
  expect(Object.keys(openWorldInputs(snapshot, mark(name), {}).foods)).not.toContain("universe:tofu-firm");
  expect(Object.keys(livePool(open, mark(name)))).not.toContain("universe:tofu-firm");
});

it("a device plan reads the bundled foods once for an unchanged Avoid list", () => {
  const snapshot = overTheWire(openSnapshot());
  const open = openWorldInputs(snapshot, mark("Silken tofu"), {});
  scans.count = 0;
  livePool(open, mark("Silken tofu"));
  openWorldInputs(snapshot, mark("Silken tofu"), {});
  expect(scans.count).toBe(0);
  expect(Object.keys(livePool(open, mark("Firm tofu")))).not.toContain("universe:tofu-firm");
  expect(scans.count).toBe(1);
});

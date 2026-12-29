// A block that the search gave, also one from a diet choice in the setup, stays on a meal that the coach composes.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/catalog", async (load) => ({ ...await load<object>(),
  searchFoods: async () => ({ catalogVersion: 1, hits: [] }) }));
import { composeMeal } from "@/lib/coach/compose";
import { composeTemplateMeal } from "@/lib/coach/compose-template";
import { defaultPorts } from "@/lib/server/coach-ports";
import type { StoredProfile } from "@/lib/server/constraints";
import { chicken, mkHit, OPEN_PROFILE, runCompose } from "./_w4c1_compose";
import { makeFakeSupabase, matchFilter, type DbRow } from "@/tests/server/_helpers";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", FOOD = "11111111-1111-4111-8111-111111111111";
const TARGET = { kcal: 500, protein: 30, carbs: 50, fat: 15 };

function searchOf(flags: string[]) {
  const row: DbRow = { id: FOOD, user_id: USER, name: "Granola", brand: null, kind: "label_scan", per_100g: { energy_kcal: 450 },
    allergen_tags: [], ingredients_text: "Oats, egg whites, honey.", rev: 1, deleted_at: null, catalog_food_id: null, created_at: "2026-09-01T00:00:00Z" };
  const db = makeFakeSupabase({ user_settings: [{ user_id: USER, diet_prefs: { flags } }] }, {
    rpc: async () => ({ data: FOOD, error: null }),
    onQuery: (s) => s.table !== "user_foods" ? undefined
      : { data: [row].filter((f) => s.filters.every((x) => x.op === "ilike" || matchFilter(f, x))), error: null },
  });
  const profile = { ...OPEN_PROFILE, conditions: [], notes: null } as StoredProfile;
  return defaultPorts(db, db, () => "id", { tz: "UTC", date: "2026-10-05" }, { profile }).searchFoods;
}

describe("a block that the search gave", () => {
  const blocked = mkHit("b1", "Pork sausage", 300, 15, 2, 25, { blocked: true });

  it("stays on a composed meal", async () => {
    const meal = await runCompose("sausage", { sausage: [blocked] });
    expect([meal.items[0]?.verdict, meal.flagged]).toEqual(["blocked", ["Pork sausage"]]);
  });

  it("keeps the food out of a suggested meal", async () => {
    const meal = await composeTemplateMeal(USER, { wish: "x", slot: null, target: TARGET, anchorProtein: chicken.name,
      mealType: "lunch", mealClock: null, rotation: 0 }, OPEN_PROFILE,
      { searchFoods: async () => [{ ...chicken, blocked: true }], eatsNames: async () => [chicken.name] });
    expect(meal.items).toEqual([]);
  });

  it.each([[["no_eggs"], "blocked"], [[], "allowed"]])("marks the person's own food under the diet %j", async (flags, verdict) => {
    const searchFoods = searchOf(flags);
    const [hit] = await searchFoods(USER, "granola", 3);
    expect(hit.blocked === true).toBe(verdict === "blocked");
    const meal = await composeMeal(USER, { wish: "granola", target: TARGET }, OPEN_PROFILE, { searchFoods });
    expect(meal.items[0]?.verdict).toBe(verdict);
  });
});

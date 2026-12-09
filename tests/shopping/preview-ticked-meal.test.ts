// Browser walk 2026-12-08 E2E-3: ticking a meal eaten freezes the shown plate into an item override
// without followPlan (lib/plan/tick-freeze.ts). The shopping preview read that freeze as a user edit
// and refused to plan the period ("… has a saved edit or swap."). An eaten slot is final: the
// preview skips it and plans the rest. A real edit on an uneaten slot still blocks.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ingredient, recipe } from "../recipes/fixture";
import { frozenTick, tickMutationId } from "@/lib/plan/tick-freeze";

const mocks = vi.hoisted(() => ({
  candidates: [] as unknown[],
  storePreview: vi.fn(async () => ({ data: "preview-1", error: null })),
}));

vi.mock("@/lib/server/targets", () => ({
  activeProfile: vi.fn(async () => ({ id: "target-1", rev: 3,
    training_macros: { kcal: 2000, protein: 120, carbs: 200, fat: 70 },
    rest_macros: { kcal: 2000, protein: 120, carbs: 200, fat: 70 } })),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc: mocks.storePreview }) }));
vi.mock("@/lib/server/recipe-candidates", () => ({
  loadRecipeCandidates: vi.fn(async () => ({ candidates: mocks.candidates,
    noResultReasons: [], rulesFingerprint: "rules-1" })),
  loadRecipeDetail: vi.fn(),
}));
vi.mock("@/lib/shopping/repository", () => ({
  getPeriod: vi.fn(async () => null), listPantry: vi.fn(async () => []),
}));
vi.mock("@/lib/server/day-context", () => ({ loggedEntries: vi.fn(async () => []) }));
vi.mock("@/lib/recipes/slot-target", () => ({
  authoritativeSlotTarget: vi.fn(() => ({ kcal: 200, protein: 20, carbs: 20, fat: 5 })),
}));

const { previewShopping } = await import("@/lib/server/recipe-plan");

type Row = Record<string, unknown>;
/** A read-only PostgREST stand-in: equality and null filters only; range filters pass. */
function fakeClient(tables: Record<string, Row[]>): SupabaseClient {
  return { from(table: string) {
    const filters: [string, unknown][] = [];
    const rows = () => (tables[table] ?? []).filter((row) =>
      filters.every(([key, value]) => !(key in row) || row[key] === value));
    const builder: Record<string, unknown> = {
      select: () => builder, gte: () => builder, lte: () => builder, gt: () => builder,
      order: () => builder, limit: () => builder,
      eq: (key: string, value: unknown) => { filters.push([key, value]); return builder; },
      is: (key: string, value: unknown) => { filters.push([key, value]); return builder; },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null }),
    };
    return builder;
  } } as unknown as SupabaseClient;
}

const soup = { ...recipe({ recipeId: "soup", revisionId: "soup-v1", name: "Lentil soup",
  ingredients: [ingredient({ seq: 1, name: "lentils", foodRefId: "lentils" })] }),
eligibility: { status: "eligible" as const, reasons: [] } };

const draft = { startDate: "2026-10-01", endDate: "2026-10-02", timezone: "UTC", people: 1,
  mealCoverage: ["meal-1"], mode: "balanced" as const, effort: "standard" as const,
  maxActiveMinutes: null, variety: "high" as const, budgetAmount: null, currency: "USD",
  locale: "US-CO", lockMode: "none" as const };

const eatenAt = "2026-10-01T08:05:00.000Z";
/** What a tick on Today stores: the eaten mark and the frozen plate, exactly as writeEatenSlot does. */
const tickedDay = {
  user_id: "user-1", local_date: "2026-10-01", rev: 2, day_type_override: null, swaps: {},
  eaten_slots: { "meal-1": { eaten_at: eatenAt, changed_at: eatenAt } },
  item_overrides: { "meal-1": frozenTick(undefined, { baseMealId: "suggested:oats",
    title: "Oats with berries", components: [] }, tickMutationId("2026-10-01", "meal-1", eatenAt)) },
};
const tables = (days: Row[]) => ({
  recipe_plan_state: [{ rev: 1 }], recipe_plan_selections: [],
  user_settings: [{ meals_per_day: 3, diet_prefs: null }], plan_days: days,
});

describe("previewShopping with a meal ticked eaten (browser walk E2E-3)", () => {
  beforeEach(() => {
    mocks.candidates = [soup];
    mocks.storePreview.mockClear();
  });

  it("skips the ticked slot and plans the rest of the period", async () => {
    // The stored shape is the tick's own: a freeze with no followPlan, not a user edit.
    expect(tickedDay.item_overrides["meal-1"]).not.toHaveProperty("followPlan");
    const result = await previewShopping(fakeClient(tables([tickedDay])), "user-1",
      { draft, basket: [] });
    expect(result.blockingIssues).toEqual([]);
    expect(result.choices.map((row) => `${row.localDate}:${row.slotId}`))
      .toEqual(["2026-10-02:meal-1"]);
  });

  it("still blocks a slot the user edited and has not eaten", async () => {
    const edited = { ...tickedDay, eaten_slots: {} };
    const result = await previewShopping(fakeClient(tables([edited])), "user-1",
      { draft, basket: [] });
    expect(result.blockingIssues).toHaveLength(1);
    expect(result.blockingIssues[0]).toMatch(/Meal 1\)? on 2026-10-01 has a saved edit or swap\.$/);
  });
});

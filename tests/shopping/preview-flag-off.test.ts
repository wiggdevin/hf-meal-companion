// Phase 20 1a (B2): with PRICE_BOOK_ENABLED off the shopping preview answer is byte-identical to the
// answer taken before the price meter existed (spec D1, D12). The fixture was captured from the
// code as it stood before this change; never regenerate it to make a diff pass.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ingredient, recipe } from "../recipes/fixture";

const FIXED_ID = "11111111-1111-4111-8111-111111111111";
const mocks = vi.hoisted(() => ({
  candidates: [] as unknown[],
  storePreview: vi.fn(async () => ({ data: "preview-1", error: null })),
  existing: null as unknown,
}));

vi.mock("node:crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:crypto")>()), randomUUID: () => FIXED_ID }));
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
  getPeriod: vi.fn(async () => mocks.existing), listPantry: vi.fn(async () => []),
}));
vi.mock("@/lib/server/day-context", () => ({ loggedEntries: vi.fn(async () => []) }));
vi.mock("@/lib/recipes/slot-target", () => ({
  authoritativeSlotTarget: vi.fn(() => ({ kcal: 200, protein: 20, carbs: 20, fat: 5 })),
}));

const { previewShopping } = await import("@/lib/server/recipe-plan");

type Row = Record<string, unknown>;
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

const eligible = (partial: Parameters<typeof recipe>[0]) =>
  ({ ...recipe(partial), eligibility: { status: "eligible" as const, reasons: [] } });
const oats = eligible({ recipeId: "oats", revisionId: "oats-v1", name: "Overnight oats",
  dishTags: ["oats", "breakfast"], ingredients: [ingredient({ seq: 1, name: "oats" })] });
const bowl = eligible({ recipeId: "bowl", revisionId: "bowl-v1", name: "Steak bowl",
  dishTags: ["beef", "lunch"], ingredients: [ingredient({ seq: 1, name: "beef" })] });
const draft = { startDate: "2026-10-01", endDate: "2026-10-02", timezone: "UTC", people: 1,
  mealCoverage: ["breakfast", "lunch"], mode: "balanced" as const, effort: "standard" as const,
  maxActiveMinutes: null, variety: "balanced" as const, budgetAmount: 40, currency: "USD",
  locale: "US-CO", lockMode: "none" as const };
const tables = { recipe_plan_state: [{ rev: 1 }], recipe_plan_selections: [],
  user_settings: [{ meals_per_day: 3, diet_prefs: null, slot_times: {}, shift_minutes: 0 }] };

const fixture = JSON.parse(readFileSync(
  new URL("./preview-flag-off.fixture.json", import.meta.url), "utf8")) as Record<string, unknown>;

describe("shopping preview with the price book off", () => {
  beforeEach(() => {
    mocks.candidates = [oats, bowl];
    mocks.existing = null;
    vi.stubEnv("PRICE_BOOK_ENABLED", "");
  });

  it("carries the planner's budget notes and price reasons, as before", async () => {
    const result = await previewShopping(fakeClient(tables), "user-1", { draft, basket: [] });
    expect(result.compromise).toContain("Price coverage is incomplete; the budget cannot be confirmed.");
    expect(result.price.unknownReasons.length).toBeGreaterThan(0);
    expect(result).not.toHaveProperty("priceSummary");
  });

  it("is byte-identical to the pre-change answer for a new list", async () => {
    const result = await previewShopping(fakeClient(tables), "user-1", { draft, basket: [] });
    expect(JSON.stringify(result)).toBe(JSON.stringify(fixture.newList));
  });

  it("is byte-identical to the pre-change answer for a saved list with a manual line", async () => {
    const period = { id: FIXED_ID, userId: "user-1", ...draft, locale: "US-CO", title: null,
      planRevision: 0, revision: 4 };
    mocks.existing = { period, purchaseWindows: [], readComplete: true, lines: [{ id: "man-1", periodId: FIXED_ID,
      origin: "manual", name: "Birthday candles", identity: null, category: "manual",
      needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
      purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false,
      note: "kids", revision: 2 }] };
    const result = await previewShopping(fakeClient(tables), "user-1",
      { periodId: FIXED_ID, expectedRevision: 4, draft, basket: [] });
    expect(JSON.stringify(result)).toBe(JSON.stringify(fixture.savedList));
  });
});

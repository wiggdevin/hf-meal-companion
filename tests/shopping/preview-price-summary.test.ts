// Phase 20 1a (B2): with PRICE_BOOK_ENABLED on, the shopping preview carries the store-neutral
// price summary and drops the planner's two budget notes and per-line price reasons (spec D6, D10).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { quoteKeyForLine } from "@/lib/shopping/pricing";
import { ingredient, recipe } from "../recipes/fixture";

const FIXED_ID = "11111111-1111-4111-8111-111111111111";
const mocks = vi.hoisted(() => ({
  candidates: [] as unknown[],
  storePreview: vi.fn(async () => ({ data: "preview-1", error: null })),
  existing: null as unknown,
  quotes: vi.fn(async () => [] as unknown[]),
}));

vi.mock("node:crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:crypto")>()), randomUUID: () => FIXED_ID }));
vi.mock("@/lib/server/price-book", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/price-book")>()), listQuotes: mocks.quotes }));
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

const quoteFor = (key: string, id: string) => ({ id, key, storeId: null, storeName: null,
  basis: "per_weight" as const, amount: 5, quantity: 1, unit: "kg" as const, gramsPerUnit: 1000,
  currency: "USD", source: "manual" as const, observedAt: new Date().toISOString(),
  createdAt: new Date().toISOString() });
const COVERAGE = "Price coverage is incomplete; the budget cannot be confirmed.";

describe("shopping preview with the price book on", () => {
  beforeEach(() => {
    mocks.candidates = [oats, bowl];
    mocks.existing = null;
    mocks.quotes.mockReset().mockResolvedValue([]);
    vi.stubEnv("PRICE_BOOK_ENABLED", "on");
  });

  it("sends a price summary and no planner budget notes or per-line reasons", async () => {
    const result = await previewShopping(fakeClient(tables), "user-1", { draft, basket: [] });
    expect(result.priceSummary).toMatchObject({ currency: "USD", budgetAmount: 40, requiredLines: 2,
      pricedLines: 0, unpricedLines: 2, estimatedCheckoutAmount: null, readComplete: true });
    expect(result.compromise).not.toContain(COVERAGE);
    expect(result.informationalIssues).not.toContain(COVERAGE);
    expect(result.informationalIssues.some((text) => text.startsWith("Price or purchase quantity")))
      .toBe(false);
    expect(result.price.unknownReasons).toEqual([]);
    // The old price object stays on the wire for an older phone.
    expect(result.price).toMatchObject({ currency: "USD", requiredLines: 2, pricedLines: 0 });
  });

  it("prices the list from the price book", async () => {
    const first = await previewShopping(fakeClient(tables), "user-1", { draft, basket: [] });
    mocks.quotes.mockResolvedValue(first.lines.map((row, index) =>
      quoteFor(quoteKeyForLine(row), `q${index}`)));
    const result = await previewShopping(fakeClient(tables), "user-1", { draft, basket: [] });
    // 200 g of each food at 5.00 per kg is 1.00 each.
    expect(result.priceSummary).toMatchObject({ requiredLines: 2, pricedLines: 2,
      knownSubtotal: 2, estimatedCheckoutAmount: 2, budgetMet: true, budgetAmount: 40 });
  });

  it("a price-book failure degrades to today's answer: planner notes stay, no summary", async () => {
    mocks.quotes.mockRejectedValue(new Error("price book down"));
    const result = await previewShopping(fakeClient(tables), "user-1", { draft, basket: [] });
    expect(result).not.toHaveProperty("priceSummary");
    expect(result.compromise).toContain(COVERAGE);
    expect(result.price.unknownReasons.length).toBeGreaterThan(0);
  });

  it("refuses a saved list that was only partly read", async () => {
    const period = { id: FIXED_ID, userId: "user-1", ...draft, title: null, planRevision: 0, revision: 4 };
    mocks.existing = { period, purchaseWindows: [], lines: [], readComplete: false };
    await expect(previewShopping(fakeClient(tables), "user-1",
      { periodId: FIXED_ID, expectedRevision: 4, draft, basket: [] }))
      .rejects.toMatchObject({ status: 503, code: "shopping_unavailable" });
  });

  it("the two planner note strings still match what the planner writes", () => {
    const planner = readFileSync(new URL("../../lib/shopping/planner.ts", import.meta.url), "utf8");
    expect(planner).toContain(COVERAGE);
    expect(planner).toContain("Estimated checkout cost exceeds the selected budget.");
  });
});

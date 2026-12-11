/** Phase 20 1b R4 (spec D8): minProtein filters before the limit; the chips fold into one search. */
import { describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import type { CatalogRecipe } from "@/lib/recipe-catalog/types";
import { findRecipeCandidates } from "@/lib/recipes/candidates";
import { cheapEnough, chipResults, NO_CHIPS, priceChipShown, withChips } from "@/lib/recipes/filter-chips";
import { recipe } from "./fixture";

const mocks = vi.hoisted(() => ({ candidates: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/recipe-access", () => ({
  requireRecipeUser: vi.fn(async () => ({ userId: "account", client: {} })) }));
vi.mock("@/lib/server/recipe-candidates", () => ({ loadMarkedRecipeCandidates: mocks.candidates }));
vi.mock("@/lib/server/price-book", () => ({ priceBookEnabled: () => false, listQuotes: vi.fn() }));
const { GET } = await import("@/app/api/recipes/route");

const withProtein = (id: string, name: string, protein: number | null): CatalogRecipe => recipe({
  recipeId: id, revisionId: `${id}-v1`, name,
  nutritionPerServing: { kcal: { value: 400, status: "known", sourceRevisionId: 1 },
    protein: { value: protein, status: protein === null ? "unknown" : "known", sourceRevisionId: 1 } },
});

describe("minProtein (D8)", () => {
  // "stew" ranks the stews first; the limit is 1, so a floor applied after the limit would leave nothing.
  const pool = [withProtein("a", "Bean stew", 12), withProtein("b", "Lentil stew", null),
    withProtein("c", "Chicken bowl", 41), withProtein("d", "Tofu bowl", 35)];
  const run = (minProtein?: number) => findRecipeCandidates(pool,
    { query: "stew", limit: 1, ...(minProtein ? { minProtein } : {}) }, { profile: EMPTY_PROFILE });

  it("filters before the limit, leaving out an unknown protein", () => {
    expect(run().candidates.map((r) => r.recipeId)).toEqual(["a"]);
    expect(run(35).candidates.map((r) => r.recipeId)).toEqual(["c"]);
    expect(findRecipeCandidates(pool, { query: "", minProtein: 35, limit: 64 }, { profile: EMPTY_PROFILE })
      .candidates.map((r) => r.recipeId).sort()).toEqual(["c", "d"]);
  });

  it("reaches the catalog read from GET /api/recipes and rejects a bad value", async () => {
    mocks.candidates.mockResolvedValue({ candidates: [], noResultReasons: [], exactMatch: true, rulesFingerprint: null });
    const ok = await GET(new Request("http://x/api/recipes?q=&minProtein=35&limit=3"));
    expect(ok.status).toBe(200);
    expect(mocks.candidates.mock.calls[0][2]).toMatchObject({ minProtein: 35, limit: 3 });
    expect((await GET(new Request("http://x/api/recipes?q=&minProtein=0"))).status).toBe(400);
    mocks.candidates.mockClear();
    await GET(new Request("http://x/api/recipes?q=stew"));
    expect(mocks.candidates.mock.calls[0][2]).not.toHaveProperty("minProtein");
  });
});

describe("chips (D8)", () => {
  it("combine: 15 min caps a longer typed time, no cook sets effort none, protein sets 35 g", () => {
    expect(withChips({ query: "", maxMinutes: 40, limit: 3 }, { ...NO_CHIPS, quick: true, noCook: true, protein: true }))
      .toEqual({ query: "", maxMinutes: 15, effort: "none", minProtein: 35, limit: 3 });
    expect(withChips({ query: "", maxMinutes: 10, limit: 3 }, { ...NO_CHIPS, quick: true }).maxMinutes).toBe(10);
    expect(withChips({ query: "", limit: 3 }, NO_CHIPS)).toEqual({ query: "", limit: 3 });
  });
  it("the price chip reads the 64 pool and keeps only priced USD recipes under $4 a serving", () => {
    expect(withChips({ query: "", limit: 3 }, { ...NO_CHIPS, cheap: true }).limit).toBe(64);
    const cost = (perServing: number | null, status = "priced", currency: string | null = "USD") =>
      ({ cost: { status, perServing, wholePackages: null, pricedIngredients: 1, requiredIngredients: 1, currency } }) as never;
    expect(cheapEnough(cost(3.99))).toBe(true);
    expect(cheapEnough(cost(4))).toBe(false);
    expect(cheapEnough(cost(2, "partial"))).toBe(false);
    expect(cheapEnough(cost(2, "priced", "EUR"))).toBe(false);
    expect(cheapEnough({})).toBe(false);
    const rows = [cost(5), cost(1), cost(2), cost(3), cost(3.5)];
    expect(chipResults(rows, { ...NO_CHIPS, cheap: true }, 3)).toEqual([rows[1], rows[2], rows[3]]);
    expect(chipResults(rows, NO_CHIPS, 3)).toEqual(rows);
  });
  it("shows the price chip only when a result has a fully priced USD serving", () => {
    expect(priceChipShown([{}])).toBe(false);
    expect(priceChipShown([{ cost: { currency: "EUR" } as never }])).toBe(false);
    expect(priceChipShown([{}, { cost: { status: "priced", perServing: 9, currency: "USD" } as never }])).toBe(true);
  });
});

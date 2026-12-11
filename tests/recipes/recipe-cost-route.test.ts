/**
 * GET /api/recipes attaches the D7 cost per recipe only when the price book is on (the account
 * already has Shopping access: `requireRecipeUser` answers first). Off, the body is unchanged.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { identityKey } from "@/lib/shopping/aggregate";
import { ingredientIdentity } from "@/lib/shopping/ingredient-identity";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { ingredient, recipe } from "./fixture";

const mocks = vi.hoisted(() => ({
  enabled: true, candidates: vi.fn(), quotes: vi.fn(), periods: vi.fn(), day: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/recipe-access", () => ({
  requireRecipeUser: vi.fn(async () => ({ userId: "account", client: {} })) }));
vi.mock("@/lib/server/recipe-candidates", () => ({ loadMarkedRecipeCandidates: mocks.candidates }));
vi.mock("@/lib/server/price-book", () => ({
  priceBookEnabled: () => mocks.enabled, listQuotes: mocks.quotes }));
vi.mock("@/lib/shopping/repository", () => ({ listPeriods: mocks.periods }));
vi.mock("@/lib/server/account-day", () => ({ accountDay: mocks.day }));

const { GET } = await import("@/app/api/recipes/route");

const beans = ingredient({ seq: 1, name: "beans", purchaseGrams: 100 });
const priced: RecipeCandidate = { ...recipe({ servings: 2, ingredients: [beans] }),
  eligibility: { status: "eligible", reasons: [] } };
const unpriced: RecipeCandidate = { ...recipe({ recipeId: "salad", revisionId: "salad-v1",
  ingredients: [ingredient({ seq: 1, name: "kale" })] }), eligibility: { status: "eligible", reasons: [] } };
const quote = (over: Partial<PriceBookQuote> = {}): PriceBookQuote => ({
  id: "q1", key: identityKey(ingredientIdentity(beans)!), storeId: null, storeName: null,
  basis: "package", amount: 5, quantity: 500, unit: "g", gramsPerUnit: 500, currency: "USD",
  source: "manual", observedAt: "2026-12-10", createdAt: "2026-12-10T10:00:00Z", ...over,
});
const read = async () => {
  const response = await GET(new Request("http://x/api/recipes?q=stew"));
  return { status: response.status, body: await response.json() };
};

beforeEach(() => {
  mocks.enabled = true;
  mocks.candidates.mockResolvedValue({ candidates: [priced, unpriced], noResultReasons: [],
    exactMatch: true, rulesFingerprint: "fp" });
  mocks.quotes.mockResolvedValue([quote()]);
  mocks.periods.mockResolvedValue([{ currency: null }, { currency: "USD" }, { currency: "EUR" }]);
  mocks.day.mockResolvedValue({ date: "2026-12-11" });
});

describe("GET /api/recipes cost (D7)", () => {
  it("attaches the cost, in the first list currency in picker order, as of the account day", async () => {
    const { status, body } = await read();
    expect(status).toBe(200);
    expect(body.recipes[0].cost).toEqual({ status: "priced", perServing: 0.5, wholePackages: 5,
      pricedIngredients: 1, requiredIngredients: 1, currency: "USD" });
    expect(body.recipes[1].cost).toMatchObject({ status: "unknown", perServing: null, currency: "USD" });
    expect(mocks.day).toHaveBeenCalledWith({}, "account",
      expect.objectContaining({ clientDay: null }));
  });
  it("makes every recipe unknown when no list has a currency", async () => {
    mocks.periods.mockResolvedValue([{ currency: null }]);
    const { body } = await read();
    expect(body.recipes.map((row: { cost: unknown }) => row.cost)).toEqual([
      { status: "unknown", perServing: null, wholePackages: null, pricedIngredients: 0,
        requiredIngredients: 1, currency: null },
      { status: "unknown", perServing: null, wholePackages: null, pricedIngredients: 0,
        requiredIngredients: 1, currency: null }]);
  });
  it("sends no cost field and reads no price when the price book is off", async () => {
    mocks.enabled = false;
    const { body } = await read();
    expect(body.recipes.every((row: object) => !("cost" in row))).toBe(true);
    expect(body.recipes[0]).toEqual(JSON.parse(JSON.stringify(priced)));
    expect(mocks.quotes).not.toHaveBeenCalled();
    expect(mocks.periods).not.toHaveBeenCalled();
  });
  it("omits cost and still answers 200 when a price read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.quotes.mockRejectedValue(new Error("down"));
    const { status, body } = await read();
    expect(status).toBe(200);
    expect(body.count).toBe(2);
    expect(body.recipes.every((row: object) => !("cost" in row))).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

/** GET /api/recipes filters (minProtein, chips) and optional D7 price-book costs. */
import { beforeEach, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { findRecipeCandidates } from "@/lib/recipes/candidates";
import { cheapEnough, chipResults, NO_CHIPS, priceChipShown, withChips } from "@/lib/recipes/filter-chips";
import { identityKey } from "@/lib/shopping/aggregate";
import { ingredientIdentity } from "@/lib/shopping/ingredient-identity";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import { cand, known, unknownN } from "./_support";
import { ingredient, recipe } from "./fixture";

const m = vi.hoisted(() => ({ enabled: false, candidates: vi.fn(), quotes: vi.fn(), periods: vi.fn(), day: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: vi.fn(async () => ({ userId: "account", client: {} })) }));
vi.mock("@/lib/server/recipe-candidates", () => ({ loadMarkedRecipeCandidates: m.candidates }));
vi.mock("@/lib/server/price-book", () => ({ priceBookEnabled: () => m.enabled, listQuotes: m.quotes }));
vi.mock("@/lib/shopping/repository", () => ({ listPeriods: m.periods }));
vi.mock("@/lib/server/account-day", () => ({ accountDay: m.day }));
const { GET } = await import("@/app/api/recipes/route");

const withP = (id: string, name: string, p: number | null) => recipe({ recipeId: id, revisionId: `${id}-v1`, name,
  nutritionPerServing: { kcal: known(400), protein: p === null ? unknownN(1) : known(p) } });
const beans = ingredient({ seq: 1, name: "beans", purchaseGrams: 100 });
const priced = cand({ servings: 2, ingredients: [beans] });
const unpriced = cand({ recipeId: "salad", revisionId: "salad-v1", ingredients: [ingredient({ seq: 1, name: "kale" })] });
const quote: PriceBookQuote = { id: "q1", key: identityKey(ingredientIdentity(beans)!), storeId: null, storeName: null,
  basis: "package", amount: 5, quantity: 500, unit: "g", gramsPerUnit: 500, currency: "USD",
  source: "manual", observedAt: "2026-12-10", createdAt: "2026-12-10T10:00:00Z" };
const read = async (q = "q=stew") => {
  const r = await GET(new Request(`http://x/api/recipes?${q}`)); return { status: r.status, body: await r.json() };
};
beforeEach(() => {
  m.enabled = false;
  m.candidates.mockReset().mockResolvedValue({ candidates: [priced, unpriced], noResultReasons: [],
    exactMatch: true, rulesFingerprint: "fp" });
  m.quotes.mockReset().mockResolvedValue([quote]);
  m.periods.mockReset().mockResolvedValue([{ currency: null }, { currency: "USD" }, { currency: "EUR" }]);
  m.day.mockReset().mockResolvedValue({ date: "2026-12-11" });
});

it("filters minProtein before limit, validates query param, and folds filter chips (D8)", async () => {
  const pool = [withP("a", "Bean stew", 12), withP("b", "Lentil stew", null), withP("c", "Chicken bowl", 41),
    withP("d", "Tofu bowl", 35)];
  const ids = (q: Parameters<typeof findRecipeCandidates>[1]) =>
    findRecipeCandidates(pool, q, { profile: EMPTY_PROFILE }).candidates.map((r) => r.recipeId);
  expect([ids({ query: "stew", limit: 1 }), ids({ query: "stew", limit: 1, minProtein: 35 }),
    ids({ query: "", minProtein: 35, limit: 64 }).sort()]).toEqual([["a"], ["c"], ["c", "d"]]);

  m.candidates.mockResolvedValue({ candidates: [], noResultReasons: [], exactMatch: true, rulesFingerprint: null });
  expect([(await read("q=&minProtein=35&limit=3")).status, (await read("q=&minProtein=0")).status]).toEqual([200, 400]);
  expect(m.candidates.mock.calls[0][2]).toMatchObject({ minProtein: 35, limit: 3 });
  m.candidates.mockClear(); await read("q=stew");
  expect(m.candidates.mock.calls[0][2]).not.toHaveProperty("minProtein");

  expect([withChips({ query: "", maxMinutes: 40, limit: 3 }, { ...NO_CHIPS, quick: true, noCook: true, protein: true }),
    withChips({ query: "", maxMinutes: 10, limit: 3 }, { ...NO_CHIPS, quick: true }).maxMinutes,
    withChips({ query: "", limit: 3 }, NO_CHIPS),
    withChips({ query: "", limit: 3 }, { ...NO_CHIPS, cheap: true }).limit]).toEqual([
    { query: "", maxMinutes: 15, effort: "none", minProtein: 35, limit: 3 }, 10, { query: "", limit: 3 }, 64]);
  const c = (perServing: number | null, status = "priced", currency: string | null = "USD") =>
    ({ cost: { status, perServing, wholePackages: null, pricedIngredients: 1, requiredIngredients: 1, currency } }) as never;
  const rows = [c(5), c(1), c(2), c(3), c(3.5)];
  expect([cheapEnough(c(3.99)), cheapEnough(c(4)), cheapEnough(c(2, "partial")), cheapEnough(c(2, "priced", "EUR")),
    cheapEnough({}), chipResults(rows, { ...NO_CHIPS, cheap: true }, 3), chipResults(rows, NO_CHIPS, 3),
    priceChipShown([{}]), priceChipShown([{ cost: { currency: "EUR" } as never }]),
    priceChipShown([{}, { cost: { status: "priced", perServing: 9, currency: "USD" } as never }])])
    .toEqual([true, false, false, false, false, [rows[1], rows[2], rows[3]], rows, false, false, true]);
});

it("attaches D7 costs in list currency, handles missing currency, off flag, and read errors", async () => {
  m.enabled = true; const r1 = await read();
  expect([r1.status, r1.body.recipes[0].cost]).toEqual([200,
    { status: "priced", perServing: 0.5, wholePackages: 5, pricedIngredients: 1, requiredIngredients: 1, currency: "USD" }]);
  expect(r1.body.recipes[1].cost).toMatchObject({ status: "unknown", perServing: null, currency: "USD" });
  expect(m.day).toHaveBeenCalledWith({}, "account", expect.objectContaining({ clientDay: null }));
  m.periods.mockResolvedValue([{ currency: null }]);
  const unk = { status: "unknown", perServing: null, wholePackages: null, pricedIngredients: 0,
    requiredIngredients: 1, currency: null };
  expect((await read()).body.recipes.map((r: { cost: unknown }) => r.cost)).toEqual([unk, unk]);
  m.enabled = false; m.quotes.mockClear(); m.periods.mockClear(); const off = (await read()).body;
  expect([off.recipes.every((r: object) => !("cost" in r)), off.recipes[0], m.quotes.mock.calls.length,
    m.periods.mock.calls.length]).toEqual([true, JSON.parse(JSON.stringify(priced)), 0, 0]);
  m.enabled = true; const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  m.quotes.mockRejectedValue(new Error("down")); const err = await read();
  expect([err.status, err.body.count, err.body.recipes.every((r: object) => !("cost" in r)),
    warn.mock.calls.length > 0]).toEqual([200, 2, true, true]);
  warn.mockRestore();
});

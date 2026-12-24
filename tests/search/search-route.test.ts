import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getDetail } from "@/app/api/foods/[id]/route";
import { GET as getSearch } from "@/app/api/foods/search/route";
import { HttpError, requireUser } from "@/lib/server/auth";
import { getFoodDetail, NoActiveCatalogVersion, searchFoods } from "@/lib/server/catalog";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { expectRateLimited } from "./_helpers";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/catalog", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/catalog")>()), getFoodDetail: vi.fn(), searchFoods: vi.fn(),
}));
const [mockedUser, mockedSearch, mockedDetail] = [vi.mocked(requireUser), vi.mocked(searchFoods), vi.mocked(getFoodDetail)];
const [SEARCH_RES, DETAIL] = [
  { hits: [], queryClass: "generic" as const, autoResolve: null, catalogVersion: "v1" },
  { catalogFoodId: 7, revisionId: 70, description: "Chicken, breast, roasted", brand: null,
    source: "fdc_sr_legacy" as const, qualityClass: "analytical" as const, qualityFlags: [], prepState: "roasted" as const,
    score: 0, prefStatus: null, policy: { verdict: "unverified" as const }, category: "Poultry Products",
    catalogVersion: "fdc-2026-09", attribution: "USDA FoodData Central — SR Legacy (fdc-2026-09)",
    per100g: {}, portions: [], ingredients: [], policyCategories: [], ingredientsText: null, ingredientsTextIsLabel: true,
    nameOnlyAllergenHints: [], kcalPer100g: null, simplePer100g: null,
    servingPortions: [{ id: null, label: "100 g", grams: 100, kcal: null }], defaultPortion: null },
];
const sReq = (q: string) => new Request(`https://app.test/api/foods/search${q}`, { headers: { "x-forwarded-for": "1.1.1.1" } });
const dReq = (id: string) => new Request(`https://app.test/api/foods/${id}`, { headers: { "x-forwarded-for": "2.2.2.2" } });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
beforeEach(() => {
  resetRateLimits();
  mockedUser.mockReset().mockResolvedValue({ userId: "user-a", client: {} as never });
  mockedSearch.mockReset().mockResolvedValue(SEARCH_RES);
  mockedDetail.mockReset().mockResolvedValue(DETAIL);
});
describe("GET /api/foods/search and GET /api/foods/[id]", () => {
  it("serves search filters and enforces 401/413/503/500/429", async () => {
    const ok = await getSearch(sReq("?q=chicken"));
    expect([ok.status, await ok.json()]).toEqual([200, SEARCH_RES]);
    expect(mockedSearch).toHaveBeenCalledWith({}, { q: "chicken", brand: undefined, prep: undefined, limit: 25 }, "user-a");
    await getSearch(sReq("?q=oil&brand=Kirkland&prep=roasted&limit=5"));
    expect(mockedSearch).toHaveBeenCalledWith({}, { q: "oil", brand: "Kirkland", prep: "roasted", limit: 5 }, "user-a");
    mockedUser.mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in to continue."));
    const unauth = await getSearch(sReq("?q=chicken"));
    mockedSearch.mockRejectedValueOnce(new NoActiveCatalogVersion());
    const unavail = await getSearch(sReq("?q=chicken"));
    mockedSearch.mockRejectedValueOnce(new Error('relation "catalog_food_revisions" does not exist'));
    const err = await getSearch(sReq("?q=chicken"));
    expect([unauth.status, await unauth.json(), (await getSearch(sReq(`?q=rice&pad=${"x".repeat(8500)}`))).status,
      unavail.status, (await unavail.json()).error, err.status, JSON.stringify(await err.json()).includes("relation")])
      .toEqual([401, { error: "unauthorized", message: "Sign in to continue." }, 413, 503, "catalog_unavailable", 500, false]);
    resetRateLimits();
    await expectRateLimited(() => getSearch(sReq("?q=rice")), 120, "rate_limited");
  });
  it.each(["?q=", "", "?q=%20%20%20", "?q=rice&brand=%20%09", "?q=rice&limit=abc",
    `?q=${"a".repeat(121)}`, "?q=rice&limit=0", "?q=rice&limit=26", "?q=rice&prep=sous-vide"])(
    "400s on invalid search query %j", async (query) => {
      const res = await getSearch(sReq(query));
      expect([res.status, (await res.json()).error, mockedSearch.mock.calls.length]).toEqual([400, "bad_request", 0]);
    });
  it("serves detail, enforces 401/404/503/429, and 400s invalid ids", async () => {
    const ok = await getDetail(dReq("7"), ctx("7"));
    expect([ok.status, await ok.json()]).toEqual([200, DETAIL]);
    expect(mockedDetail).toHaveBeenCalledWith({}, 7, "user-a");
    mockedUser.mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in to continue."));
    const r401 = await getDetail(dReq("7"), ctx("7"));
    mockedDetail.mockRejectedValueOnce(new HttpError(404, "not_found", "No active revision for that food."));
    const r404 = await getDetail(dReq("9"), ctx("9"));
    mockedDetail.mockRejectedValueOnce(new NoActiveCatalogVersion());
    const unavail = await getDetail(dReq("7"), ctx("7"));
    expect([r401.status, r404.status, unavail.status, (await unavail.json()).error])
      .toEqual([401, 404, 503, "catalog_unavailable"]);
    for (const id of ["chicken", "-3", "1.5"]) {
      mockedDetail.mockClear();
      expect([(await getDetail(dReq(id), ctx(id))).status, mockedDetail.mock.calls.length]).toEqual([400, 0]);
    }
    resetRateLimits();
    await expectRateLimited(() => getDetail(dReq("7"), ctx("7")), 120);
  });
});

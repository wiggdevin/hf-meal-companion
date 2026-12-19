import { beforeEach, describe, expect, it, vi } from "vitest";
import { err, ok, stubClient, type Row, type TableMap } from "@/tests/helpers/coloc/lib/server/_harness";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  ensureCatalogRevisionFacets: vi.fn(), ensureUserFoodFacets: vi.fn(), activeRevisionsByFood: vi.fn(),
}));
vi.mock("@/lib/foods/facet-warm", () => ({
  ensureCatalogRevisionFacets: mocks.ensureCatalogRevisionFacets, ensureUserFoodFacets: mocks.ensureUserFoodFacets,
}));
vi.mock("@/lib/server/log-evidence", () => ({ activeRevisionsByFood: mocks.activeRevisionsByFood }));
const [{ warmEatsFacets }, { warmFoodCacheKey }, { catalogWarmFood }] = await Promise.all([
  import("./eats-facet-warm"), import("@/lib/foods/facet-keys"), import("@/lib/foods/catalog-ingredients"),
]);
const rev = (id: number) => ({ id, description: `Food ${id}`, brand: null, category: "Cereal Grains",
  prep_state: null, catalog_ingredients: [], catalog_portions: [] });
const hashOf = (id: number) => warmFoodCacheKey(catalogWarmFood(rev(id))).inputHash;
const OLD = `\\x${"0".repeat(64)}`;
const OCC = ["breakfast_fit", "lunch_fit", "dinner_fit", "snack_fit"];
const facet = (id: number, name: string, r = 2, h = hashOf(id)) =>
  ({ food_key: `catalog_revision:${id}`, input_hash: h, facet: name, rubric_version: r });
const cRef = (id: string, foodId: number) => ({ id, kind: "catalog", user_food_id: null, catalog_food_id: foodId });
const uRef = (id: string, foodId: string) => ({ id, kind: "user", user_food_id: foodId, catalog_food_id: null });
const warmRes = (judged = 0, errors = 0) => ({ foods: 0, judged, skipped: 0, unknown: 0, writes: judged,
  errors, batches: [], retryableUnknown: errors, nonRetryable: [] });
const warm = (tables: TableMap, opts?: { maxFoods?: number }) => warmEatsFacets(stubClient(tables) as never, "user-1", opts);
const eats = (refs: Row[], extra: TableMap = {}): TableMap => ({
  user_food_prefs: ok(refs.map((r) => ({ food_ref_id: r.id }))), food_refs: ok(refs), food_facets: ok([]), ...extra,
});
const revs = (...pairs: [number, number][]) => mocks.activeRevisionsByFood.mockResolvedValue(new Map(pairs.map(([k, v]) => [k, [v]])));
const ZERO = { foods: 0, warmed: 0, skipped: 0, errors: 0, stoppedEarly: false };
const cat = (facets: Row[]) => eats([cRef("ref-catalog", 501)], { catalog_food_revisions: ok([rev(9001)]), food_facets: ok(facets) });
beforeEach(() => {
  vi.clearAllMocks(); mocks.activeRevisionsByFood.mockResolvedValue(new Map());
  mocks.ensureCatalogRevisionFacets.mockResolvedValue(warmRes()); mocks.ensureUserFoodFacets.mockResolvedValue(warmRes());
});
describe("warmEatsFacets", () => {
  it.each([
    ["empty Eats list", { user_food_prefs: ok([]) }, ZERO],
    ["unowned user-food ref", eats([uRef("ref-user", "not-mine")], { user_foods: ok([]) }), ZERO],
    ["read failure (never throws)", { user_food_prefs: err(new Error("down")) }, { ...ZERO, errors: 1 }],
  ])("handles %s", async (_l, tables, exp) => {
    await expect(warm(tables)).resolves.toEqual(exp);
    expect(mocks.ensureCatalogRevisionFacets).not.toHaveBeenCalled();
    expect(mocks.ensureUserFoodFacets).not.toHaveBeenCalled();
  });
  it("warms uncached catalog and user foods, charged to the caller", async () => {
    revs([501, 9001]);
    mocks.ensureCatalogRevisionFacets.mockResolvedValue(warmRes(26));
    mocks.ensureUserFoodFacets.mockResolvedValue(warmRes(26));
    const res = await warm(eats([cRef("ref-catalog", 501), uRef("ref-user", "food-7")],
      { user_foods: ok([{ id: "food-7", rev: 2 }]) }), { maxFoods: 40 });
    expect(mocks.ensureCatalogRevisionFacets).toHaveBeenCalledWith([9001], expect.objectContaining({ userId: "user-1" }));
    expect(mocks.ensureUserFoodFacets).toHaveBeenCalledWith(["food-7"], expect.objectContaining({ userId: "user-1" }));
    expect(res).toEqual({ foods: 2, warmed: 52, skipped: 0, errors: 0, stoppedEarly: false });
  });
  it.each([
    ["skips already-warm current rubrics", [facet(9001, "human_food", 1), ...OCC.map((f) => facet(9001, f))],
      false, { ...ZERO, foods: 1, skipped: 1 }],
    ["re-warms older input hash (r2 BLOCK 2)", [facet(9001, "human_food", 1), ...OCC.map((f) => facet(9001, f, 2, OLD))],
      true, { foods: 1, skipped: 0 }],
    ["re-warms partial v2 occasion facets", [facet(9001, "human_food", 1), facet(9001, "breakfast_fit", 2)],
      true, { foods: 1, skipped: 0 }],
  ])("%s", async (_l, facets, called, exp) => {
    revs([501, 9001]);
    expect(await warm(cat(facets))).toMatchObject(exp);
    if (called) expect(mocks.ensureCatalogRevisionFacets).toHaveBeenCalledWith([9001], expect.anything());
    else expect(mocks.ensureCatalogRevisionFacets).not.toHaveBeenCalled();
  });
  it("re-warms v1 occasion food after never-warmed foods", async () => {
    revs([1, 101], [2, 102]);
    const tables = eats([cRef("r1", 1), cRef("r2", 2)], { catalog_food_revisions: ok([rev(101), rev(102)]),
      food_facets: ok([facet(101, "human_food", 1), facet(101, "breakfast_fit", 1)]) });
    expect(await warm(tables, { maxFoods: 1 })).toMatchObject({ foods: 2, skipped: 1 });
    expect(mocks.ensureCatalogRevisionFacets).toHaveBeenCalledWith([102], expect.anything());
    await warm(tables, { maxFoods: 2 });
    expect(mocks.ensureCatalogRevisionFacets).toHaveBeenLastCalledWith([102, 101], expect.anything());
  });
  it("counts nothing warm when revision read fails", async () => {
    revs([501, 9001]);
    expect(await warm(eats([cRef("ref-catalog", 501)], { catalog_food_revisions: err({ message: "db down" }) })))
      .toEqual({ ...ZERO, foods: 1, errors: 1 });
    expect(mocks.ensureCatalogRevisionFacets).not.toHaveBeenCalled();
  });
  it("caps foods sent to Jev at maxFoods", async () => {
    revs([1, 101], [2, 102], [3, 103]);
    const res = await warm(eats([cRef("r1", 1), cRef("r2", 2), cRef("r3", 3)]), { maxFoods: 2 });
    expect(mocks.ensureCatalogRevisionFacets).toHaveBeenCalledTimes(1);
    expect(mocks.ensureCatalogRevisionFacets.mock.calls[0][0] as number[]).toHaveLength(2);
    expect(res).toMatchObject({ foods: 3, skipped: 1 });
  });
  it("stops after catalog batch trouble without starting user-food batch", async () => {
    revs([1, 101]); mocks.ensureCatalogRevisionFacets.mockResolvedValue(warmRes(0, 1));
    const res = await warm(eats([cRef("ref-catalog", 1), uRef("ref-user", "food-9")],
      { user_foods: ok([{ id: "food-9", rev: 1 }]) }));
    expect(mocks.ensureCatalogRevisionFacets).toHaveBeenCalledTimes(1);
    expect(mocks.ensureUserFoodFacets).not.toHaveBeenCalled();
    expect(res).toMatchObject({ stoppedEarly: true, errors: 1, skipped: 1 });
  });
});

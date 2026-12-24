import { describe, expect, it, vi } from "vitest";
import { err, ok, stubClient } from "@/tests/helpers/coloc/lib/server/_harness";

const getFoodDetail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/catalog", () => ({ getFoodDetail }));
vi.mock("@/lib/server/day-context", () => ({
  foodNamesFor: async (_c: unknown, ids: string[]) => new Map(ids.map((id) => [id, id === "ref-c" ? "Banana, raw" : "Other"])),
}));
vi.mock("@/lib/server/coach", () => ({
  mapCatalogFoodHit: (hit: { description: string }, _d: unknown, refId: string) => ({ name: hit.description, foodRefId: refId }),
}));
import { eatsOwnFood } from "@/lib/server/eats-own-food";

const base = () => stubClient({
  user_food_prefs: ok([{ food_ref_id: "ref-c" }, { food_ref_id: "ref-x" }]),
  food_refs: ok([{ id: "ref-c", catalog_food_id: 7 }, { id: "ref-x", catalog_food_id: 9 }]),
}) as never;
const BANANA = { name: "Banana, raw", foodRefId: "ref-c" };
describe("eatsOwnFood", () => {
  it("returns the account's own food first, with no catalog read", async () => {
    const find = eatsOwnFood(base(), vi.fn(async () => ({ name: "Eggs, large", foodRefId: "u1" }) as never));
    expect(await find("u", "Eggs, large")).toMatchObject({ foodRefId: "u1" });
    expect(getFoodDetail).not.toHaveBeenCalled();
  });
  it("resolves a catalog Eats food through its own ref and one detail read", async () => {
    getFoodDetail.mockResolvedValue({ description: "Banana, raw" });
    expect(await eatsOwnFood(base(), async () => null)("u", "banana,  raw")).toEqual(BANANA);
    expect(getFoodDetail).toHaveBeenCalledWith(expect.anything(), 7, "u");
  });
  it("answers null for a name not on Eats, so the caller searches", async () => {
    expect(await eatsOwnFood(base(), async () => null)("u", "Seitan")).toBeNull();
  });
});
describe("eatsOwnFood per account", () => {
  it("keeps each account's Eats map apart and reads again after a failure", async () => {
    let calls = 0;
    const db = stubClient((t) => t !== "user_food_prefs" ? ok([{ id: "ref-c", catalog_food_id: 7 }])
      : (calls += 1) === 1 ? err(new Error("down")) : ok([{ food_ref_id: "ref-c" }])) as never;
    getFoodDetail.mockResolvedValue({ description: "Banana, raw" });
    const find = eatsOwnFood(db, async () => null);
    expect([await find("a", "Banana, raw"), await find("a", "Banana, raw"), await find("b", "Banana, raw")])
      .toEqual([null, BANANA, BANANA]);
    expect(calls).toBe(3);
  });
});

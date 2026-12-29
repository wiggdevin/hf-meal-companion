// @vitest-environment jsdom
// "Not verified" from the search stays on the search card, on the Favored mark and on a composed meal.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ evidence: vi.fn(), unread: false }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach/suggest-policy")>()), loadSuggestionEvidence: mocks.evidence,
}));
import { render, screen } from "@testing-library/react";
import FoodSearchBlock from "@/components/coach/blocks/food_search";
import { hydrateFoodSearch } from "@/lib/coach/blocks/hydrate-food-search";
import { withFavorClearance } from "@/lib/coach/eats-clearance";
import type { FoodHit } from "@/lib/coach/executors";
import { foodSearchBlockV1Schema } from "@/lib/coach/ui-blocks";
import { mapCatalogFoodHit } from "@/lib/server/coach";
import type { FoodDetail, FoodSearchHit } from "@/lib/server/catalog";
import { mkHit, OPEN_PROFILE, REF, runCompose } from "./_w4c1_compose";

const catalogHit = (verdict: "allowed" | "unverified") => mapCatalogFoodHit(
  { catalogFoodId: 7, description: "Rice", brand: null, policy: { verdict }, prefStatus: null, source: "usda_sr" } as unknown as FoodSearchHit,
  { catalogFoodId: 7, revisionId: 7, per100g: {}, ingredients: [], kcalPer100g: 400, checkedAllergens: [], allergenEvidence: {},
    policyCategories: [], defaultPortion: null } as unknown as FoodDetail, REF("u1"));
const rice = mkHit("u1", "Rice, white, cooked", 130, 2.7, 28, 0.3, { prefStatus: null, catalogFoodRevisionId: 7, rowRead: true, category: [], unverified: true });

describe("a food the search could not verify", () => {
  it("is marked by the search", () => {
    expect([catalogHit("unverified").unverified, catalogHit("allowed").unverified]).toEqual([true, undefined]);
  });

  it("is marked on the search card, and on the screen", () => {
    const block = hydrateFoodSearch("s1", { query: "rice", intent: "browse" }, [rice], OPEN_PROFILE)!;
    expect(foodSearchBlockV1Schema.parse(block).results[0]).toMatchObject({ unverified: true, blocked: false });
    render(<FoodSearchBlock block={block} ctx={{} as never} />);
    expect(screen.getByText("Not verified")).toBeTruthy();
  });

  it("is not cleared for a Favored mark", async () => {
    mocks.evidence.mockResolvedValue({ status: "ready", preferenceFlags: [], byIdentity: { [`ref:${REF("u1")}`]: {
      allergenTags: [], allergenEvidence: {}, checkedAllergens: [], ingredientsText: null, foodName: "Rice, white, cooked", foodBrand: null,
      policyCategories: [], facets: {}, noCook: null, onEatsList: false, onAvoidList: false, role: null } } });
    const favor = async (hit: FoodHit) => (await withFavorClearance("synthetic-user", [hit], OPEN_PROFILE))[0].favor;
    expect([await favor({ ...rice, unverified: undefined }), await favor(rice)]).toEqual(["allowed", "unverified"]);
  });

  it("stays not verified on a composed meal", async () => {
    const meal = await runCompose("rice", { rice: [rice] }, { profile: OPEN_PROFILE });
    expect(meal.items[0]?.verdict).toBe("unverified");
  });
});

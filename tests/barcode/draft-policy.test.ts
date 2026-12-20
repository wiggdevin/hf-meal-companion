/** Draft built without a read-back (replica lag) derives policyCategories and flags unread text the same way. */
import { describe, expect, it, vi } from "vitest";
import { resolveBarcode } from "@/lib/server/barcode";
import { fakeClient } from "./fake-client";
import { emptyBarcodeTables, GTIN, NOW, REF_ID, RULES } from "./_helpers";

vi.mock("@/lib/catalog/fdc-map", async (orig) => {
  const actual = await orig<typeof import("@/lib/catalog/fdc-map")>();
  return {
    ...actual,
    fdcBrandedToRevision: (...args: Parameters<typeof actual.fdcBrandedToRevision>) => {
      const draft = actual.fdcBrandedToRevision(...args);
      if ("reject" in draft) return draft;
      const { policyCategories: _d, ...rest } = draft;
      return rest as typeof draft;
    },
  };
});

async function resolveDraft(food: Record<string, unknown>, constraintRows: Record<string, unknown>[] = RULES) {
  const { client } = fakeClient(
    { ...emptyBarcodeTables(), constraint_profiles: constraintRows },
    {
      catalog_write_provider_revision: () => ({ catalog_food_id: 12, revision_id: 34, version_label: "fdc_branded-2026-09-19" }),
      get_or_create_food_ref: REF_ID,
    },
  );
  const res = await resolveBarcode(client, client, "user-a", { gtin: GTIN }, {
    fetchOff: vi.fn().mockResolvedValue({ status: 404 }),
    fetchFdc: vi.fn().mockResolvedValue({ fdcId: 1, gtinUpc: "4006381333931", ...food }), now: () => NOW,
  });
  expect(res.status).toBe("resolved");
  if (res.status !== "resolved") throw new Error(res.status);
  return res.match;
}
const ONIONS = {
  description: "ONIONS, RAW", brandedFoodCategory: "Vegetables and Vegetable Products",
  foodNutrients: [{ nutrientId: 1008, unitName: "KCAL", value: 40 }],
};

describe("match built from draft without read-back", () => {
  it("derives policy categories, allows no-profile accounts, and flags unread text unverified", async () => {
    const blocked = await resolveDraft(ONIONS);
    expect([blocked.revisionId, blocked.policy]).toEqual([34, expect.objectContaining({
      verdict: "blocked", reason: "category:onion_garlic",
    })]);
    expect((await resolveDraft(ONIONS, [])).policy).toMatchObject({ verdict: "unverified" });
    const unread = await resolveDraft({
      description: "BISCUITS", ingredients: "Farine de blé, lait, beurre",
      foodNutrients: [{ nutrientId: 1008, unitName: "KCAL", value: 450 }],
    });
    expect(unread.qualityFlags).toContain("allergens_text_unconfirmed");
    expect(unread.policy).toMatchObject({ verdict: "unverified" });
  });
});

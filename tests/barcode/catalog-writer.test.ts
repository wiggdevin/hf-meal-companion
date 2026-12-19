import { describe, expect, it, vi } from "vitest";
import { writeProviderRevision } from "@/lib/server/catalog-writer";
import { emptyPer100g, type RevisionDraft } from "@/lib/catalog/off-map";
import { GTIN, NOW_ISO } from "./_helpers";

const DRAFT: RevisionDraft = {
  description: "Apple & blueberry pouch", brand: "Ella's Kitchen", qualityClass: "crowd",
  per100g: { ...emptyPer100g(), energy_kcal: 60, protein: 0.4 },
  portions: [{ description: "1 pouch (90 g)", gramWeight: 90 }],
  ingredients: [{ seq: 1, name: "Apple juice concentrate", allergenTags: ["apple"] }],
  ingredientsText: "Apple juice concentrate", qualityFlags: [], category: null,
  policyCategories: [], sourceId: GTIN, publishedAt: NOW_ISO,
};
describe("writeProviderRevision", () => {
  it("sends the draft to the one RPC and returns camelCase ids", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { catalog_food_id: 12, revision_id: 34, version_label: "off-2026-09-19" }, error: null,
    });
    expect(await writeProviderRevision({ rpc } as never, "off", GTIN, DRAFT, "user-a"))
      .toEqual({ catalogFoodId: 12, revisionId: 34, versionLabel: "off-2026-09-19" });
    expect(rpc).toHaveBeenCalledWith("catalog_write_provider_revision", {
      p_user_id: "user-a", p_source: "off", p_gtin14: GTIN, p_draft: DRAFT,
    });
  });

  it.each([
    ["RPC error", { data: null, error: { message: "duplicate key value 42P01" } }, { status: 502, code: "catalog_write_failed" }],
    ["empty response", { data: null, error: null }, { status: 502 }],
  ])("throws 502 on %s without leaking provider detail", async (_l, res, expected) => {
    await expect(writeProviderRevision({ rpc: vi.fn().mockResolvedValue(res) } as never, "off", GTIN, DRAFT, "user-a"))
      .rejects.toMatchObject(expected);
  });
});

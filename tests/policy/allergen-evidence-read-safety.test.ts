/** Read errors never become empty maps, and unassessed catalog/barcode foods stay unverified. */
import { describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { readAllergenEvidence } from "@/lib/server/allergen-evidence";
import { resolveBarcode } from "@/lib/server/barcode";
import { scannedAllergenFacts } from "@/lib/server/barcode-policy";
import { getFoodDetail, searchFoods } from "@/lib/server/catalog";
import { fakeClient } from "@/tests/barcode/fake-client";
import { COMPLETE_LABEL, mockDb } from "./_helpers";

const failRead = () => mockDb({ readError: (t) => t === "food_allergen_evidence" ? { message: "read timed out" } : null }).client;
const RULES = { user_id: "user-a", avoid_allergens: ["peanut"], avoid_food_ref_ids: [],
  banned_categories: [], conditions: [], custom_rules: [] };
const ROWS = [
  { food_revision_id: 34, seq: 1, name: "Oats", allergen_tags: [], raw_text: null },
  { food_revision_id: 34, seq: 2, name: "Sugar", allergen_tags: [], raw_text: null },
];
const GTIN = "04006381333931";
const NOW = new Date("2026-09-19T12:00:00.000Z");

describe("allergen evidence read safety", () => {
  it("propagates read errors and keeps unassessed catalog/barcode foods unverified", async () => {
    await expect(readAllergenEvidence(failRead(), ["catalog_revision:1"])).rejects.toThrow("read timed out");
    await expect(scannedAllergenFacts(failRead(), "user-1", { ...EMPTY_PROFILE, avoid_allergens: ["sesame"] },
      34, COMPLETE_LABEL, [])).rejects.toThrow();

    for (const [source, brand, description, ingredients] of [
      ["fdc_branded", "Acme", "Granola bar, chocolate chip", []],
      ["off", "Acme", "Granola bar, chocolate chip", ROWS],
      ["fdc_sr_legacy", null, "Cookies, chocolate chip, commercially prepared", []],
    ] as const) {
      const { client } = fakeClient({
        catalog_versions: [{ version_label: "v1", is_active: true }],
        catalog_food_revisions: [{ id: 34, catalog_food_id: 12, description, brand, category: null,
          policy_categories: [], prep_state: null, quality_class: "crowd", quality_flags: [], is_active: true,
          catalog_foods: { source }, catalog_food_nutrients: [], catalog_portions: [], catalog_ingredients: ingredients }],
        catalog_ingredients: [...ingredients], catalog_portions: [], catalog_food_nutrients: [],
        food_refs: [], user_foods: [], food_allergen_evidence: [], user_allergen_checks: [],
        constraint_profiles: [RULES],
      }, { catalog_search: [{ catalog_food_id: 12, revision_id: 34, description, brand, source, quality_class: "crowd",
        quality_flags: [], prep_state: null, score: 0.9, pref_status: null, category: null, policy_categories: [] }] });
      const search = await searchFoods(client, { q: "granola" }, "user-a");
      const detail = await getFoodDetail(client, 12, "user-a", { catalogVersion: "v1" });
      for (const policy of [search.hits[0].policy, detail.policy]) {
        expect(policy.verdict).toBe("unverified");
        expect(policy.allergens).toEqual([expect.objectContaining({ allergen: "peanut", outcome: "unknown" })]);
      }
    }

    const ref = { get_or_create_food_ref: "11111111-1111-4111-8111-111111111111" };
    const cached = fakeClient({
      catalog_barcodes: [{ gtin14: GTIN, catalog_food_id: 12, source: "off", published_at: "2026-09-01T00:00:00Z" }],
      catalog_food_revisions: [{ id: 34, catalog_food_id: 12, description: "Granola bar, chocolate chip", brand: "Acme",
        quality_class: "crowd", quality_flags: [], is_active: true,
        catalog_versions: { version_label: "off-2026-09-01", imported_at: "2026-09-01T00:00:00Z" },
        catalog_food_nutrients: [], catalog_portions: [], catalog_ingredients: ROWS }],
      constraint_profiles: [RULES], user_food_prefs: [], catalog_barcode_lookups: [],
      food_allergen_evidence: [], user_allergen_checks: [],
    }, ref);
    const r1 = await resolveBarcode(cached.client, cached.client, "user-a", { gtin: GTIN }, { fetchOff: vi.fn(), now: () => NOW });
    expect(r1.status === "resolved" && r1.cached && r1.match.policy.verdict).toBe("unverified");

    const fresh = fakeClient({ catalog_barcodes: [], constraint_profiles: [RULES], catalog_food_revisions: [],
      catalog_barcode_lookups: [], food_allergen_evidence: [], user_allergen_checks: [] }, {
      ...ref, catalog_write_provider_revision: () =>
        ({ catalog_food_id: 12, revision_id: 34, version_label: "fdc_branded-2026-09-19" }),
    });
    const r2 = await resolveBarcode(fresh.client, fresh.client, "user-a", { gtin: GTIN }, {
      fetchOff: vi.fn().mockResolvedValue({ status: 404 }), now: () => NOW,
      fetchFdc: vi.fn().mockResolvedValue({ fdcId: 1, description: "GRANOLA BAR", gtinUpc: "4006381333931",
        brandOwner: "Acme", foodNutrients: [{ nutrientId: 1008, unitName: "KCAL", value: 450 }] }),
    });
    expect(r2.status === "resolved" && r2.match.policy.verdict).toBe("unverified");
  });
});

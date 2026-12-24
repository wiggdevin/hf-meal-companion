import { expect, it } from "vitest";
import { barcodeDraft } from "@/lib/server/coach-attachments";
import { fakeClient } from "../barcode/fake-client";
const REVISION = {
  id: 90, catalog_food_id: 9, description: "Snack mix", brand: null, category: null, policy_categories: [],
  quality_class: "crowd", quality_flags: [], catalog_versions: { version_label: "off-2026-09" },
  catalog_food_nutrients: [], catalog_portions: [],
  catalog_ingredients: [
    { seq: 1, name: "Water", allergen_tags: [], raw_text: null },
    { seq: 2, name: "rice", allergen_tags: [], raw_text: null },
    { seq: 3, name: "salt.", allergen_tags: [], raw_text: null },
  ],
};
it.each([
  ["nonverbatim ingredient list", REVISION, "00000000000000", "90", "ref-1", "peanut"],
  ["unbranded packaged row without whole-food clearance",
    { ...REVISION, id: 91, description: "Chicken breast", brand: null, catalog_ingredients: [] },
    "00000000000001", "91", "ref-2", "dairy"],
])("barcodeDraft stays unverified for %s", async (_l, rev, gtin14, revisionId, foodRefId, allergen) => {
  const { client } = fakeClient({
    catalog_food_revisions: [rev], catalog_barcodes: [{ gtin14, catalog_food_id: 9, source: "off" }],
    food_refs: [{ id: foodRefId, catalog_food_id: 9 }], user_food_prefs: [],
    constraint_profiles: [{ user_id: "u1", avoid_allergens: [allergen], avoid_food_ref_ids: [], banned_categories: [] }],
    food_allergen_evidence: [], user_allergen_checks: [],
  });
  const draft = await barcodeDraft(client, "u1", { kind: "barcode", gtin14, revisionId, foodRefId } as never);
  if (!("status" in draft) || draft.status !== "resolved") throw new Error("expected a resolved draft");
  expect(draft.match.policy.verdict).toBe("unverified");
  expect(draft.match.policy.allergens).toContainEqual(
    expect.objectContaining({ allergen, outcome: "unknown", text: `Check the label for ${allergen}` }));
});

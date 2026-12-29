/** A dairy rule held only in the profile reads a label's own milk statement, as catalog search does. */
import { describe, expect, it } from "vitest";
import { resolveBarcode } from "@/lib/server/barcode";
import { mergeScannedAllergenFacts } from "@/lib/server/barcode-policy";
import { barcodeDraft } from "@/lib/server/coach-attachments";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { fakeClient, type TableRows } from "./fake-client";
import { GTIN, NOW, REF_ID } from "./_helpers";

const revision = (text: string) => ({
  id: 34, catalog_food_id: 12, description: "Snack bar", brand: "Acme", category: null, policy_categories: [],
  quality_class: "label", quality_flags: [], is_active: true,
  catalog_versions: { version_label: "off-2026-09-01", imported_at: "2026-09-01T00:00:00Z" },
  catalog_food_nutrients: [], catalog_portions: [],
  catalog_ingredients: [{ seq: 1, name: "water", allergen_tags: ["soy", "egg"], raw_text: text }],
});
const dairy = { id: "user::contains_dairy", profileId: "user", facet: "contains_dairy", strength: "never",
  confirmation: "confirmed", expiresAt: null, hardBasis: "user_rule" };
const tables = (text: string, rules: object[]): TableRows => ({
  catalog_barcodes: [{ gtin14: GTIN, catalog_food_id: 12, source: "off", published_at: "2026-09-01T00:00:00Z" }],
  catalog_food_revisions: [revision(text)], catalog_barcode_lookups: [],
  food_refs: [{ id: REF_ID, catalog_food_id: 12, kind: "catalog" }],
  constraint_profiles: [{ user_id: "user-a", ...TEST_PROFILE, avoid_allergens: [], banned_categories: [] }],
  user_dietary_profiles: [{ user_id: "user-a", profile_id: "user", source: "user",
    confirmed_at: "2026-09-01T00:00:00Z", rules, options: {}, notes: null }],
});
const client = (t: TableRows) => fakeClient(t, { get_or_create_food_ref: REF_ID, food_name_norm: "snack bar" }).client;
const verdicts = async (text: string, rules: object[]) => {
  const res = await resolveBarcode(client(tables(text, rules)), client(tables(text, rules)), "user-a", { gtin: GTIN }, { now: () => NOW });
  if (res.status !== "resolved") throw new Error(res.status);
  const { draft } = await barcodeDraft(client(tables(text, rules)), "user-a",
    { kind: "barcode", gtin14: GTIN, revisionId: "34", foodRefId: REF_ID } as never);
  return [res.match.policy.verdict, draft.match.policy.verdict];
};

const STATED = "Water, sugar, salt. Contains soy milk egg.";

describe("a milk statement and a profile-only dairy rule", () => {
  it("blocks on the scan and on the coach card", async () => {
    expect(await verdicts(STATED, [dairy])).toEqual(["blocked", "blocked"]);
  });
  it("changes nothing for an account with no dairy rule", async () => {
    expect(await verdicts(STATED, [])).toEqual(["allowed", "allowed"]);
  });
  it("adds no clearance when the label states no milk", async () => {
    for (const text of ["Water, sugar, salt. Contains soy egg.", "Water, sugar, salt."]) {
      // Nothing about dairy reaches the policy: a "not listed" here would clear a diet choice.
      expect(mergeScannedAllergenFacts({ ...TEST_PROFILE, avoid_allergens: [] }, 34, text, ["soy", "egg"],
        { checks: new Map(), stored: new Map() }).allergenEvidence, text).toEqual({});
    }
    expect(await verdicts("Water, sugar, salt. Contains soy egg.", [dairy]))
      .toEqual(await verdicts("Water, sugar, salt.", [dairy]));
  });
});

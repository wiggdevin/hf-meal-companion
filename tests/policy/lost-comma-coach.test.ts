/** A coach meal reads "Contains soy milk egg" as milk, although the raw ingredient rows tag only soy and egg. */
import { expect, it } from "vitest";
import { hitVerdict } from "@/lib/coach/compose-item";
import { logCommitPolicyIssues } from "@/lib/coach/log-policy";
import { searchExactUserFoods } from "@/lib/server/coach-ports";
import { mapCatalogFoodHit } from "@/lib/server/coach";
import { evidenceForItems } from "@/lib/server/log-evidence";
import { LABEL_FOOD_PLACEHOLDER_REF } from "@/lib/server/log-label-food";
import { fakeDb } from "@/tests/helpers/occasion-fake-db";
import { makeFakeSupabase } from "@/tests/server/_helpers";

const TEXT = "Water, sugar, salt. Contains soy milk egg.";
const dairy = { avoid_allergens: ["dairy"], avoid_food_ref_ids: [], banned_categories: [] };
const stored = { dairy: { level: "not_listed" as const, labelComplete: true } };

const catalogHit = (ingredientsTextIsLabel: boolean) => mapCatalogFoodHit(
  { description: "Synthetic drink", brand: null, prefStatus: null, source: "off", policy: { verdict: "allowed" } } as never,
  { catalogFoodId: 5, revisionId: 1, per100g: {}, ingredients: [{ allergenTags: ["soy", "egg"] }], nameOnlyAllergenHints: [],
    allergenEvidence: stored, checkedAllergens: [], ingredientsText: TEXT, ingredientsTextIsLabel, policyCategories: null,
    kcalPer100g: 10, defaultPortion: null } as never, "ref-1");

it("blocks a catalog food for a dairy allergy, over an old stored row", () => {
  expect(hitVerdict(catalogHit(true), dairy, 100)).toBe("blocked");
});
it("adds nothing from a joined list", () => {
  expect(hitVerdict(catalogHit(false), dairy, 100)).not.toBe("blocked");
});

const ownHit = async (kind: "label_scan" | "custom") => {
  const food = { id: "food-1", user_id: "synthetic-user", name: "Synthetic drink", brand: null, kind, deleted_at: null,
    per_100g: {}, ingredients_text: TEXT, allergen_tags: ["soy", "egg"], rev: 1 };
  const db = makeFakeSupabase({ user_food_prefs: [], food_allergen_evidence: [], user_allergen_checks: [] }, {
    rpc: async () => ({ data: "ref-1", error: null }),
    onQuery: (s) => (s.table === "user_foods" ? { data: [food], error: null } : undefined),
  });
  const [hit] = await searchExactUserFoods(db as never, "synthetic-user", "Synthetic drink", async () => dairy);
  return hit;
};
it("blocks the person's own scanned label", async () => {
  expect(hitVerdict(await ownHit("label_scan"), dairy, 100)).toBe("blocked");
});
it("does not read a typed food as a label", async () => {
  expect(hitVerdict(await ownHit("custom"), dairy, 100)).not.toBe("blocked");
});
it("leaves the tags as they were, so a food with none stays unchecked", () => {
  const hit = mapCatalogFoodHit(
    { description: "Synthetic drink", brand: null, prefStatus: null, source: "off", policy: { verdict: "allowed" } } as never,
    { catalogFoodId: 5, revisionId: 1, per100g: {}, ingredients: [], nameOnlyAllergenHints: [], allergenEvidence: {}, checkedAllergens: [],
      ingredientsText: TEXT, ingredientsTextIsLabel: true, policyCategories: null, kcalPer100g: 10, defaultPortion: null } as never, "ref-1");
  expect(hit.allergenTags).toBeNull();
  expect(hitVerdict(hit, dairy, 100)).toBe("blocked");
});
it("blocks logging a photographed label, which no stored food backs yet", async () => {
  const label = { name: "Synthetic drink", per100g: {}, ingredientsText: TEXT, allergenTags: ["soy", "egg"] };
  const items = [{ food_ref_id: LABEL_FOOD_PLACEHOLDER_REF, grams: 100 }] as never;
  const base = await evidenceForItems(fakeDb({ food_refs: [], user_food_prefs: [] }).client, items, label as never);
  expect(logCommitPolicyIssues(dairy, items, base, { status: "ready", byIdentity: {}, preferenceFlags: [] } as never))
    .toEqual([{ path: "items.0", message: "blocked:allergen:dairy" }]);
});

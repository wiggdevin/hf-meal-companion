import { expect, it } from "vitest";
import type { CaptureItem, LabelNutrients } from "@/lib/ai/schemas";
import type { ScoredHit } from "@/lib/capture/grounding";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { combineAllergenTags, groundItem, labelFoodOf } from "@/lib/server/capture";
import { rowsClient } from "./_ports_helpers";
const prof = (a: string): ConstraintProfile => ({ avoid_allergens: [a], avoid_food_ref_ids: [], banned_categories: [] });
const ITEM: CaptureItem = { label: "Trail mix bar", grams: 40, qty: 1, unit: "bar", confidence: 0.9 };
const HIT: ScoredHit = { catalogFoodId: 7, revisionId: 70, description: "Trail mix bar", brand: null, score: 0.95 };
const LABEL = { name: "Trail mix bar", servingGrams: 40, per100g: { energy_kcal: 200 },
  ingredientsText: "Oats, honey, raisins." } as LabelNutrients;
const PEANUT = [{ seq: 1, name: "peanut", raw_text: null, allergen_tags: ["peanut"] }];
const db = (rows = {}) => rowsClient(rows, async () => ({ data: "ref-1", error: null }));
const find = (h: ScoredHit) =>
  (async () => ({ hits: [h], queryClass: "generic" as const, catalogVersion: "v1", autoResolve: null })) as never;
it("combineAllergenTags returns null only when both are null, else dedupes", () => {
  expect([combineAllergenTags(null, null), combineAllergenTags(["peanut"], null), combineAllergenTags(null, ["peanut"]),
    combineAllergenTags(["peanut"], ["peanut", "dairy"])]).toEqual([null, ["peanut"], ["peanut"], ["peanut", "dairy"]]);
});
it("blocks on revision allergen_tags despite omitted OCR, returns checkedAllergens, and matches labelFoodOf", async () => {
  const profile = prof("peanut");
  const client = db({ catalog_ingredients: PEANUT,
    user_allergen_checks: [{ food_key: "catalog_revision:70", allergen: "peanut" }] });
  const res = await groundItem(client, "u1", ITEM, LABEL, profile, find(HIT));
  expect([res.verdict, res.checkedAllergens]).toEqual([
    expect.objectContaining({ verdict: "blocked", reason: "allergen:peanut" }), ["peanut"],
  ]);
  const card = labelFoodOf(LABEL, profile, res.storedEvidence, res.checkedAllergens, res.allergenTags);
  expect(card?.allergenWarnings?.find((w) => w.allergen === "peanut")).toMatchObject({ outcome: "present", text: "Contains peanut" });
});
it("blocks on a later untagged row naming the allergen and denies whole-food clearance to label captures", async () => {
  const sesameDb = db({ catalog_ingredients: [
    { seq: 1, name: "Oats, honey, raisins.", raw_text: "Oats, honey, raisins.", allergen_tags: null },
    { seq: 2, name: "sesame", raw_text: null, allergen_tags: null },
  ] });
  expect((await groundItem(sesameDb, "u1", ITEM, null, prof("sesame"), find(HIT))).verdict)
    .toMatchObject({ verdict: "blocked", reason: "allergen:sesame" });
  const label = { name: "Chicken breast", servingGrams: 85, per100g: { energy_kcal: 120 } } as LabelNutrients;
  const hit: ScoredHit = { catalogFoodId: 8, revisionId: 80, description: "Chicken breast", brand: null, score: 0.9 };
  const res = await groundItem(db(), "u1", ITEM, label, prof("dairy"), find(hit));
  expect([res.verdict.verdict, res.verdict.allergens]).toEqual(["unverified",
    expect.arrayContaining([expect.objectContaining({ allergen: "dairy", outcome: "unknown", text: "Check the label for dairy" })])]);
});

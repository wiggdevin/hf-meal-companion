import { describe, expect, it } from "vitest";
import { makeRule, TEST_AS_OF } from "@/tests/policy/profiles/_helpers";
import type { CaptureItem, LabelNutrients } from "@/lib/ai/schemas";
import type { ScoredHit } from "@/lib/capture/grounding";
import { evaluatePolicy, type ConstraintProfile } from "@/lib/policy/constraints";
import { combineAllergenTags, groundItem, labelFoodOf } from "@/lib/server/capture";
import { labelPolicyEvidence, type LabelFoodInput } from "@/lib/server/log-label-food";
import { rowsClient } from "./_ports_helpers";
const prof = (a: string): ConstraintProfile => ({ avoid_allergens: [a], avoid_food_ref_ids: [], banned_categories: [] });
const ITEM: CaptureItem = { label: "Trail mix bar", grams: 40, qty: 1, unit: "bar", confidence: 0.9 };
const HIT: ScoredHit = { catalogFoodId: 7, revisionId: 70, description: "Trail mix bar", brand: null, score: 0.95 };
const LABEL = { name: "Trail mix bar", servingGrams: 40, per100g: { energy_kcal: 200 },
  ingredientsText: "Oats, honey, raisins." } as LabelNutrients;
const PEANUT = [{ seq: 1, name: "peanut", raw_text: null, allergen_tags: ["peanut"] }];
const db = (rows = {}) => rowsClient(rows, async () => ({ data: "ref-1", error: null }));
const OTHER: ScoredHit = { catalogFoodId: 9, revisionId: 90, description: "Fruit bar", brand: null, score: 0.4 };
const find = (...hits: ScoredHit[]) =>
  (async () => ({ hits, queryClass: "generic" as const, catalogVersion: "v1", autoResolve: null })) as never;
describe("a typed or photographed food without a certain match", () => {
  const TOP: ScoredHit = { catalogFoodId: 7, revisionId: 70, description: "Granola bar", brand: "Synthetic B", score: 0.7 };
  const NEXT: ScoredHit = { ...TOP, catalogFoodId: 8, revisionId: 80, score: 0.69 }, MATCH = [{ ...TOP, score: 0.97 }, { ...NEXT, score: 0.5 }];
  const text = (raw_text: string) => ({ catalog_ingredients: [{ seq: 1, name: "Ingredients", raw_text, allergen_tags: [] }] });
  const CLEAN = text("Rice flour, sunflower oil, honey, salt.");
  const CHECKED = { user_allergen_checks: [{ food_key: "catalog_revision:70", allergen: "peanut" }] };
  const LISTED = { food_allergen_evidence: [{ food_key: "catalog_revision:70", allergen: "peanut", level: "not_listed", label_complete: true, source: "label" }] };
  const judge = async (rows: object, hits: ScoredHit[], label = "Trail mix bar", profile = prof("peanut")) =>
    (await groundItem(db(rows), "u1", { ...ITEM, label }, null, profile, find(...hits))).verdict.verdict;
  it.each([["ingredient list", CLEAN], ["stored label", LISTED], ["checked label", CHECKED]])(
    "is not cleared by the top hit's %s, and the matched product still is", async (_name, rows) => {
      expect([await judge(rows, [TOP, NEXT]), await judge(rows, [TOP]), await judge(rows, MATCH)]).toEqual(["unverified", "unverified", "allowed"]);
    });
  it("is not cleared as a plain food by a name either, and still warns about what the top hit or its own name holds", async () => {
    expect([await judge({}, [{ ...TOP, description: "Bananas, raw", brand: null }], "Banana"), await judge({}, [], "Banana")]).toEqual(["unverified", "unverified"]);
    expect([await judge(text("Oats, peanuts, salt."), [TOP, NEXT]), await judge({}, [TOP, NEXT], "Peanut bar"),
      await judge({}, [{ ...TOP, description: "Peanut bar" }, NEXT])]).toEqual(["blocked", "blocked", "blocked"]);
  });
  const NONE: ConstraintProfile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [] };
  it.each([
    ["a tuna species the person named", "skipjack tuna", "Tuna salad", { ...NONE, conditions: ["pregnancy"] }],
    ["a tuna species only the top hit names", "tuna", "Skipjack tuna", { ...NONE, conditions: ["pregnancy"] }],
    ["a dish during pregnancy", "sushi", "Rice bowl", { ...NONE, conditions: ["pregnancy"] }],
    ["a single avoided food", "mushroom soup", "Tomato soup", { ...NONE, avoid_food_ref_ids: ["ref-9"] }],
  ])("is never allowed for a person with any food rule: %s", async (_name, label, description, profile) => {
    const hit = { ...TOP, description, policyCategories: [] } as ScoredHit;
    expect([await judge(CLEAN, [hit, NEXT], label, profile), await judge({}, [hit], label, profile)]).toEqual(["unverified", "unverified"]);
  });
  it.each(["onion_garlic", "beans"])("is still blocked by a confirmed profile rule on a group of the top hit: %s", async (group) => {
    const profile = { ...NONE, profileRules: { items: [makeRule(group)], asOf: TEST_AS_OF } };
    const hit = (policyCategories: string[]) => [{ ...TOP, policyCategories } as ScoredHit, NEXT];
    expect([await judge(CLEAN, hit([group]), "Granola bar", profile), await judge(CLEAN, hit([]), "Granola bar", profile)]).toEqual(["blocked", "unverified"]);
  });
  it("reads the top hit's name as before, so a coconut is not blocked as a tree nut", async () => {
    expect(await judge({}, [{ ...TOP, description: "Nuts, coconut meat, raw", brand: null }], "coconut", prof("tree nuts"))).toBe("unverified");
  });
  it("stays allowed for a person with no food rules", async () => {
    expect(await judge(CLEAN, [{ ...TOP, policyCategories: [] } as ScoredHit, NEXT], "Trail mix bar", NONE)).toBe("allowed");
    for (const none of [NONE, { ...NONE, conditions: undefined }]) {
      expect(await judge({}, [{ ...TOP, prefStatus: "eats" } as ScoredHit, NEXT], "Trail mix bar", none)).toBe("allowed");
    }
  });
});
it("combineAllergenTags returns null only when both are null, else dedupes", () => {
  expect([combineAllergenTags(null, null), combineAllergenTags(["peanut"], null), combineAllergenTags(null, ["peanut"]),
    combineAllergenTags(["peanut"], ["peanut", "dairy"])]).toEqual([null, ["peanut"], ["peanut"], ["peanut", "dairy"]]);
});
it("blocks on revision allergen_tags despite omitted OCR, returns checkedAllergens, and matches labelFoodOf", async () => {
  const profile = prof("peanut");
  const client = db({ catalog_ingredients: PEANUT,
    user_allergen_checks: [{ food_key: "catalog_revision:70", allergen: "peanut" }] });
  const res = await groundItem(client, "u1", ITEM, LABEL, profile, find(HIT, OTHER));
  expect([res.verdict, res.checkedAllergens]).toEqual([
    expect.objectContaining({ verdict: "blocked", reason: "allergen:peanut" }), ["peanut"],
  ]);
  const card = labelFoodOf(LABEL, profile, res.storedEvidence, res.checkedAllergens, res.allergenTags);
  expect(card?.allergenWarnings?.find((w) => w.allergen === "peanut")).toMatchObject({ outcome: "present", text: "Contains peanut" });
});
it("blocks a label when only the text of the catalog's ingredients names the allergen", async () => {
  const rows = (raw_text: string) => ({ catalog_ingredients: [{ seq: 1, name: "Ingredients", raw_text, allergen_tags: [] }] });
  const judge = async (raw_text: string, allergen = "peanut") => {
    const profile = prof(allergen);
    const res = await groundItem(db(rows(raw_text)), "u1", ITEM, LABEL, profile, find(HIT, OTHER));
    const card = labelFoodOf(LABEL, profile, res.storedEvidence, res.checkedAllergens, res.allergenTags);
    return [res.verdict.verdict, card?.allergenWarnings?.find((w) => w.allergen === allergen)?.outcome];
  };
  expect([await judge("Oats, honey, peanuts."), await judge("Oats, honey, raisins.")]).toEqual([["blocked", "present"], ["unverified", "unknown"]]);
  expect([await judge("Oats, shrimp."), await judge("Oats, oyster extract."), await judge("Oats, shrimp.", "crustacean"),
    await judge("Oats, oyster extract.", "crustacean")].map(([verdict]) => verdict)).toEqual(["unverified", "unverified", "blocked", "unverified"]);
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

it.each([
  ["a tag", { catalog_ingredients: PEANUT }, "blocked"],
  ["a stored label", { food_allergen_evidence: [{ food_key: "catalog_revision:70", allergen: "peanut", level: "listed", label_complete: true, source: "label" }] }, "blocked"],
  ["nothing", {}, "allowed"],
])("saves the food with the allergen the catalog listed in %s", async (_name, rows, verdict) => {
  const profile = prof("peanut"), text = "Rice flour, sunflower oil, honey, salt.", label = { ...LABEL, ingredientsText: text } as LabelNutrients;
  const res = await groundItem(db(rows), "u1", ITEM, label, profile, find(HIT, OTHER));
  const saved = labelFoodOf(label, profile, res.storedEvidence, res.checkedAllergens, res.allergenTags) as LabelFoodInput;
  const later = evaluatePolicy(profile, { foodRefId: null, category: null, onEatsList: false, onAvoidList: false, ...labelPolicyEvidence(saved) });
  expect([res.verdict.verdict, later.verdict]).toEqual([verdict, verdict]);
});
describe("a photographed label whose top search hit is another product", () => {
  const BAR: CaptureItem = { label: "Protein bar", grams: 50, qty: 1, unit: "whole", confidence: 0.9, brand: "Synthetic A" };
  const NEAR: ScoredHit = { catalogFoodId: 7, revisionId: 70, description: "Protein bar", brand: "Synthetic B", score: 0.7 };
  const NEXT: ScoredHit = { ...NEAR, catalogFoodId: 8, revisionId: 80, brand: "Synthetic C", score: 0.69 };
  const MATCH: ScoredHit = { ...NEAR, brand: "Synthetic A", score: 0.97 }, REST: ScoredHit = { ...NEXT, score: 0.5 };
  const PARTIAL = "Protein blend, sugar, palm kernel oil.";
  const stored = (level: string, source = "label") => ({
    food_allergen_evidence: [{ food_key: "catalog_revision:70", allergen: "peanut", level, label_complete: true, source }] });
  const CHECKED = { user_allergen_checks: [{ food_key: "catalog_revision:70", allergen: "peanut" }] };
  const judge = async (rows: object, ingredientsText: string | undefined, hits: ScoredHit[]) => {
    const profile = prof("peanut");
    const label = { name: "Protein bar", brand: "Synthetic A", servingGrams: 50, per100g: { energy_kcal: 380 },
      ...(ingredientsText ? { ingredientsText } : {}) } as LabelNutrients;
    const res = await groundItem(db(rows), "u1", BAR, label, profile, find(...hits));
    const card = labelFoodOf(label, profile, res.storedEvidence, res.checkedAllergens, res.allergenTags);
    return [res.verdict.verdict, card?.allergenWarnings?.find((w) => w.allergen === "peanut")?.outcome];
  };
  it.each([
    ["that product's stored label, with no ingredients in the photo", stored("not_listed"), undefined],
    ["the person's check of that product", CHECKED, PARTIAL],
    ["both", { ...stored("not_listed"), ...CHECKED }, undefined],
  ])("is never cleared by %s", async (_name, rows, text) => {
    expect(await judge(rows, text, [NEAR, NEXT])).toEqual(["unverified", "unknown"]);
    expect(await judge(rows, text, [NEAR])).toEqual(["unverified", "unknown"]);
  });
  it("still warns when that product lists the allergen, and holds on evidence under review", async () => {
    expect(await judge(stored("listed"), PARTIAL, [NEAR, NEXT])).toEqual(["blocked", "present"]);
    expect(await judge({ ...stored("listed", "jev"), ...CHECKED }, PARTIAL, [NEAR, NEXT])).toEqual(["unverified", "unknown"]);
  });
  it.each<[string, string, string[], ScoredHit[], string, string[]?]>([
    ["a label named after a banned group", "Garlic crackers", [], [NEAR, NEXT], "blocked"],
    ["a label whose name says nothing about it", "Seeded crackers", [], [NEAR, NEXT], "unverified"],
    ["a banned group of that product", "Seeded crackers", ["onion_garlic"], [NEAR, NEXT], "blocked"],
    ["the groups of the matched product", "Seeded crackers", [], [MATCH, REST], "allowed"],
    ["a person with no food rules", "Seeded crackers", [], [NEAR, NEXT], "allowed", []],
  ])("judges food groups by the label, not by that product: %s", async (_name, name, policyCategories, hits, verdict, rules = ["onion_garlic"]) => {
    const label = { name, servingGrams: 50, per100g: { energy_kcal: 380 }, ingredientsText: "Rice flour, sunflower oil, salt." } as LabelNutrients;
    const profile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: rules, conditions: [] };
    const found = hits.map((hit) => ({ ...hit, policyCategories, prefStatus: "eats" }));
    expect((await groundItem(db(), "u1", BAR, label, profile, find(...found))).verdict.verdict).toBe(verdict);
  });
  it("still uses the stored label and the person's check of the matched product", async () => {
    expect(await judge(stored("not_listed"), undefined, [MATCH, REST])).toEqual(["allowed", "absent"]);
    expect(await judge(CHECKED, PARTIAL, [MATCH, REST])).toEqual(["allowed", "absent"]);
  });
});
it.each([
  ["Peanut bar", "peanut", ["blocked", "present"]], ["Honey bar", "peanut", ["allowed", "absent"]],
  ["Oyster crackers", "crustacean", ["allowed", "absent"]], ["Nuts, coconut milk", "tree nuts", ["allowed", "absent"]],
])("says on the card what the verdict says about %s", async (name, allergen, both) => {
  const profile = prof(allergen), label = { ...LABEL, name, ingredientsText: "Rice flour, sunflower oil, honey, salt." } as LabelNutrients;
  const res = await groundItem(db(), "u1", ITEM, label, profile, find(HIT, OTHER));
  const card = labelFoodOf(label, profile, res.storedEvidence, res.checkedAllergens, res.allergenTags);
  expect([res.verdict.verdict, card?.allergenWarnings?.[0]?.outcome, card?.allergenWarnings?.length]).toEqual([...both, 1]);
});

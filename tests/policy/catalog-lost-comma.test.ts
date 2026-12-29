/** "Contains soy milk egg" is read as milk by recipes, swaps, suggestions, coach checks and the stored row. */
import { describe, expect, it } from "vitest";
import { loadSuggestionEvidence } from "@/lib/coach/suggest-policy";
import { catalogWarmFood, type CatalogIngredientRow } from "@/lib/foods/catalog-ingredients";
import { evidenceFromInputs } from "@/lib/policy/allergens";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { getFoodDetail } from "@/lib/server/catalog";
import { readSwapFoods } from "@/lib/server/swap-evidence";
import { fakeDb } from "@/tests/helpers/occasion-fake-db";

const TEXT = "Water, sugar, salt. Contains soy milk egg.";
const profile = { avoid_allergens: ["dairy"], avoid_food_ref_ids: [], banned_categories: [] };
const revision = (catalog_ingredients: CatalogIngredientRow[]) => ({
  id: 1, catalog_food_id: 5, is_active: true, description: "Synthetic drink", brand: null, category: null, prep_state: null,
  policy_categories: null, quality_class: "B", quality_flags: [], catalog_food_nutrients: [], catalog_portions: [],
  catalog_ingredients, catalog_foods: { source: "off", source_id: "1" },
});
const rows: CatalogIngredientRow[] = [{ seq: 1, name: "Water", raw_text: TEXT }];
const oldRow = { dairy: { level: "not_listed" as const, labelComplete: true } };

describe.each([["one row", rows], ["a later row", [...rows, { seq: 2, name: "sugar" }]]])("%s", (_, list) => {
  const food = catalogWarmFood(revision(list));
  it("the stored row lists dairy", () => {
    expect(evidenceFromInputs({ ingredientsText: food.ingredientsText, labelComplete: food.labelComplete === true, tags: food.allergenTags }).dairy.level).toBe("listed");
  });
  it("recipes block it, over an old stored row", () => {
    expect(evaluatePolicy(profile, {
      foodRefId: "ref-1", allergenTags: food.allergenTags ?? [], category: null, onEatsList: false, onAvoidList: false,
      allergenEvidence: oldRow, ingredientsText: food.ingredientsText, ingredientsTextIsLabel: food.labelComplete === true,
    })).toMatchObject({ verdict: "blocked", reason: "allergen:dairy" });
  });
  it("swaps see dairy on the plate", async () => {
    const client = fakeDb({ catalog_food_revisions: [revision(list)], food_allergen_evidence: [], food_refs: [] }).client;
    const { refs } = await readSwapFoods(client, [], [{ kind: "catalog", refId: "ref-1", name: "Synthetic drink", catalogRevisionId: 1, catalogFoodId: 5 } as never]);
    expect(refs.get("ref-1")?.plate.dairy).toBe("present");
  });
});

it("suggestions and coach checks get the dairy tag", async () => {
  const client = fakeDb({
    catalog_food_revisions: [revision(rows)], food_allergen_evidence: [], user_allergen_checks: [], food_facets: [],
    user_settings: [], user_food_prefs: [], food_refs: [{ id: "ref-1", kind: "catalog", user_food_id: null, catalog_food_id: 5 }],
  }).client;
  const from = client.from.bind(client);
  // The double has no or(); no facet is cached for this food.
  const none = { select: () => none, in: () => none, or: () => none, order: () => none, range: async () => ({ data: [], error: null }) };
  client.from = ((table: string) => (table === "food_facets" ? none : from(table))) as typeof client.from;
  const item = { foodRefId: "ref-1", catalogFoodRevisionId: 1 } as never;
  const found = await loadSuggestionEvidence("synthetic-user", [item], { needsNoCook: false, client });
  expect(found).toMatchObject({ status: "ready" });
  expect(Object.values(found.byIdentity)[0]?.allergenTags).toEqual(["dairy"]);
});

it("the catalog detail blocks it for a dairy allergy", async () => {
  const client = fakeDb({ catalog_food_revisions: [revision(rows)], food_allergen_evidence: [], food_refs: [], catalog_versions: [] }).client;
  const detail = await getFoodDetail(client, 5, "synthetic-user", { profile, catalogVersion: "synthetic" });
  expect(detail?.policy).toMatchObject({ verdict: "blocked" });
});

/** "Contains soy milk egg" is read as milk by recipes, swaps, suggestions, coach checks and the stored row. */
import { describe, expect, it, vi } from "vitest";
import { loadSuggestionEvidence } from "@/lib/coach/suggest-policy";
import { ensureUserFoodFacets } from "@/lib/foods/facet-warm";
import { catalogWarmFood, type CatalogIngredientRow } from "@/lib/foods/catalog-ingredients";
import { evidenceFromInputs } from "@/lib/policy/allergens";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { groundItem } from "@/lib/server/capture";
import { allergenTagsByRevision, getFoodDetail } from "@/lib/server/catalog";
import { readSwapFoods } from "@/lib/server/swap-evidence";
import { fakeDb } from "@/tests/helpers/occasion-fake-db";
import { rowsClient } from "@/tests/server/_ports_helpers";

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

/** The double has no or(); no facet is cached for these foods. */
function suggestClient(tables: Record<string, Record<string, unknown>[]>) {
  const client = fakeDb({ food_allergen_evidence: [], user_allergen_checks: [], user_settings: [], user_food_prefs: [], ...tables }).client;
  const from = client.from.bind(client);
  const none = { select: () => none, in: () => none, or: () => none, order: () => none, range: async () => ({ data: [], error: null }) };
  client.from = ((table: string) => (table === "food_facets" ? none : from(table))) as typeof client.from;
  return client;
}
const scanned = { id: "food-1", user_id: "synthetic-user", name: "Synthetic drink", brand: null, ingredients_text: TEXT,
  allergen_tags: [], rev: 1, kind: "label_scan", catalog_food_id: null, deleted_at: null, per_100g: null };

it("suggestions and coach checks get the dairy tag", async () => {
  const client = suggestClient({ catalog_food_revisions: [revision(rows)], food_refs: [{ id: "ref-1", kind: "catalog", user_food_id: null, catalog_food_id: 5 }] });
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

it("suggestions get the dairy tag for a scanned label of the person's own", async () => {
  const client = suggestClient({ food_refs: [{ id: "ref-2", kind: "user", user_food_id: "food-1", catalog_food_id: null, user_foods: scanned }] });
  const found = await loadSuggestionEvidence("synthetic-user", [{ foodRefId: "ref-2", catalogFoodRevisionId: null }] as never, { needsNoCook: false, client });
  expect(Object.values(found.byIdentity)[0]?.allergenTags).toEqual(["dairy"]);
});

it("the stored row of a scanned label lists dairy", async () => {
  vi.stubGlobal("fetch", async () => { throw new Error("no network in this test"); });
  const db = fakeDb({ user_foods: [scanned], food_facets: [], food_allergen_evidence: [] });
  try { await ensureUserFoodFacets(["food-1"], { userId: "synthetic-user", admin: db.client }); }
  finally { vi.unstubAllGlobals(); }
  expect(db.tables.food_allergen_evidence.find((row) => row.allergen === "dairy")).toMatchObject({ level: "listed" });
});

it("search tags list dairy", async () => {
  const client = fakeDb({ catalog_ingredients: [{ food_revision_id: 1, seq: 1, name: "Water", raw_text: TEXT, allergen_tags: [] }] }).client;
  expect((await allergenTagsByRevision(client, [1])).tags.get(1)).toEqual(["dairy"]);
});

it("a typed food without a certain match is blocked by what the top hit's label states", async () => {
  const hit = { catalogFoodId: 5, revisionId: 1, description: "Synthetic drink", brand: null, score: 0.4 };
  const client = rowsClient({ catalog_ingredients: [{ seq: 1, name: "Water", raw_text: TEXT, allergen_tags: [] }] }, async () => ({ data: "ref-1", error: null }));
  const search = (async () => ({ hits: [hit, { ...hit, catalogFoodId: 6, revisionId: 2, score: 0.39 }], queryClass: "generic", catalogVersion: "v1", autoResolve: null })) as never;
  const item = { label: "Synthetic drink", grams: 40, qty: 1, unit: "cup", confidence: 0.9 };
  const res = await groundItem(client, "synthetic-user", item, null, profile, search);
  expect(res.verdict).toMatchObject({ verdict: "blocked", reason: "allergen:dairy" });
});

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it } from "vitest";
import { allOps, getRow } from "@/lib/sync/idb";
import { putRevision } from "@/lib/db/catalog-cache";
import { deleteRecipe, listRecipes, provisionalNutrients, recipeFoodRefId,
  recipeServingNutrition, saveRecipe } from "@/lib/recipes-client";
import { resetTestAccount } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";

let h: AccountHandle;
const rice = { seq: 1, foodRefId: "ref-rice", qty: 1, unit: "g", grams: 400, state: "cooked" as const, foodRevisionId: 11 };
beforeEach(async () => { h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); });

it("creates, updates, sorts, tombstones, guards stale deletes, and computes cached/card nutrition", async () => {
  const first = await saveRecipe({ name: "Rice tray", servings: 4, items: [rice] });
  expect([first.rev, await getRow(h, "recipes", first.recipeId), (await allOps(h))[0]]).toEqual([
    1, expect.objectContaining({ id: first.recipeId, name: "Rice tray", servings: 4, rev: 1 }),
    expect.objectContaining({ entity: "recipes", entity_id: first.recipeId, kind: "create", base_rev: null,
      payload: expect.objectContaining({ items: [{ seq: 1, food_ref_id: "ref-rice", qty: 1, unit: "g",
        grams: 400, state: "cooked", food_revision_id: 11 }] }) })]);
  const [stale] = await listRecipes();
  expect((await saveRecipe({ id: first.recipeId, baseRev: 1, name: "Rice tray revised", servings: 8, items: [rice] })).rev).toBe(2);
  expect((await allOps(h))[1]).toMatchObject({ kind: "update", base_rev: 1 });
  const opsBefore = (await allOps(h)).length;
  await expect(deleteRecipe(stale)).rejects.toThrow("This recipe changed");
  expect([(await listRecipes())[0], (await allOps(h)).length])
    .toEqual([expect.objectContaining({ name: "Rice tray revised", rev: 2 }), opsBefore]);
  await deleteRecipe((await listRecipes())[0]);
  expect([await listRecipes(), await getRow(h, "recipes", first.recipeId), (await allOps(h)).at(-1)]).toEqual([
    [], expect.objectContaining({ id: first.recipeId, rev: 3 }),
    expect.objectContaining({ entity: "recipes", entity_id: first.recipeId, kind: "delete", base_rev: 2, payload: {} })]);
  await saveRecipe({ name: "Zucchini bake", servings: 2, items: [rice] });
  await saveRecipe({ name: "Apple-free crumble", servings: 2, items: [rice] });
  expect((await listRecipes()).map((r) => r.name)).toEqual(["Apple-free crumble", "Zucchini bake"]);

  await putRevision({ revision_id: 11, catalog_food_id: 1, description: "Rice", brand: null, source: "fdc_sr_legacy",
    version_label: "v1", portions: [], cached_at: new Date().toISOString(),
    per_100g: { energy_kcal: 130, protein: 2.7, carbohydrate: 28, fat_total: 0.3, fiber_total: 0.4 } });
  const p = await provisionalNutrients([rice], 4);
  expect([p.perServing.energy_kcal, p.coverage, await recipeFoodRefId(first.recipeId),
    recipeServingNutrition({ nutrients_per_serving: { energy_kcal: 50, coverage: 0.5 } }),
    recipeServingNutrition({ nutrients_per_serving: { energy_kcal: 212.5, coverage: 1 } }),
    recipeServingNutrition({ nutrients_per_serving: { energy_kcal: null, coverage: 0 } })])
    .toEqual([130, 1, null, { kcal: 50, coverage: 0.5, nutritionComplete: false },
      { kcal: 212.5, coverage: 1, nutritionComplete: true }, { kcal: null, coverage: 0, nutritionComplete: false }]);
});

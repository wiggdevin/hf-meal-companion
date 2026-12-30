// @vitest-environment jsdom
/** A recipe's ingredient lines on a phone that did not cache every revision they saved. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { putRevision } from "@/lib/db/catalog-cache";
import { TRACKED_MACROS } from "@/lib/recipes/nutrients";
import { draftFromWire, useRecipeSheet } from "@/lib/recipes/use-recipe-sheet";
import { provisionalNutrients, type RecipeRow } from "@/lib/recipes-client";
import { closeAllAccountDbs } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";

const db = vi.hoisted(() => ({ ref: { catalog_food_id: 12 } as Record<string, unknown> }));
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: db.ref, error: null }) }) }) }) }),
}));

const cache = (revisionId: number, description: string, per_100g: Record<string, number> = {}) => putRevision({ revision_id: revisionId,
  catalog_food_id: 12, description, brand: null, source: "off", version_label: "off-1", per_100g, portions: [],
  cached_at: new Date().toISOString() });

beforeEach(async () => { await closeAllAccountDbs(); globalThis.indexedDB = new IDBFactory(); await resetTestAccount(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const oats = (seq: number, revision: number) => ({ seq, food_ref_id: "ref-oats", qty: 1, unit: "g", grams: 100, state: "raw",
  food_revision_id: revision });
const sheet = (items: Record<string, unknown>[]) =>
  renderHook(() => useRecipeSheet({ recipe: { id: "r", name: "Oats", servings: 1, yield_grams: null, items } as unknown as RecipeRow, onSaved: () => {} }));

it("asks the catalog for nothing when a recipe holds revisions the phone never cached", async () => {
  const fetched = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", fetched);
  await cache(7, "Milk");
  const { result } = sheet([{ ...oats(1, 7), food_ref_id: "ref-milk" }, oats(2, 34), oats(3, 34), { ...oats(4, 35), food_ref_id: "ref-rye" }]);
  await waitFor(() => expect(result.current.items[0].name).toBe("Milk"));
  await new Promise((r) => setTimeout(r, 20));
  expect(fetched).not.toHaveBeenCalled();
  expect(result.current.items.slice(1).map((i) => i.name)).toEqual(Array(3).fill("Saved food"));
});

it("names two lines of one food only from their own revision", async () => {
  await cache(34, "Rolled oats");
  const { result } = sheet([oats(1, 34), oats(2, 33)]);
  await waitFor(() => expect(result.current.items.map((i) => i.name)).toEqual(["Rolled oats", "Saved food"]));
});

it.each([["older first", [33, 34]], ["newer first", [34, 33]]])(
  "leaves the total unknown when one of two lines of a food has no calories, %s", async (_, revisions) => {
    await cache(34, "Rolled oats", Object.fromEntries(TRACKED_MACROS.map((c) => [c, 380])));
    const lines = revisions.map((r, i) => draftFromWire(oats(i + 1, r)));
    const total = await provisionalNutrients(lines, 1, null);
    expect([total.perServing.energy_kcal, total.coverage]).toEqual([380, 0.5]);
    expect(total.nutritionComplete).toBe(false);
  });

it("reads the very revision a line saved, so another phone shows its name and calories", async () => {
  const full = TRACKED_MACROS.map((c) => ({ nutrient_code: c, amount_per_100g: "380" }));
  db.ref = { description: "Rolled oats", catalog_food_nutrients: full };
  const { result } = sheet([oats(1, 34)]);
  await waitFor(() => expect(result.current.items[0].name).toBe("Rolled oats"));
  await waitFor(() => expect(result.current.strip).toMatchObject({ kcal: 380, nutritionComplete: true }));
});

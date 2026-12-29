// @vitest-environment jsdom
/** A recipe built on another device names its catalog ingredients on a phone that never cached them. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindAccount } from "@/lib/device/account";
import { putRevision } from "@/lib/db/catalog-cache";
import { TRACKED_MACROS } from "@/lib/recipes/nutrients";
import { draftFromWire, seededDraft, useRecipeSheet } from "@/lib/recipes/use-recipe-sheet";
import { provisionalNutrients, type RecipeRow } from "@/lib/recipes-client";
import { closeAllAccountDbs } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";

const db = vi.hoisted(() => ({ ref: { catalog_food_id: 12 } as Record<string, unknown> }));
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: db.ref, error: null }) }) }) }) }),
}));

const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const detail = (revisionId: number) => ({
  catalogFoodId: 12, revisionId, description: "Rolled oats", brand: null, source: "off", catalogVersion: "off-1",
  per100g: { energy_kcal: { amount: 380 } }, portions: [], kcalPer100g: 380, simplePer100g: null, servingPortions: [], defaultPortion: null,
});
const draft = () => draftFromWire({ seq: 1, food_ref_id: "ref-oats", qty: 1, unit: "g", grams: 100, state: "raw", food_revision_id: 34 });
const answer = (revisionId: number) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(detail(revisionId))));

beforeEach(async () => { await closeAllAccountDbs(); globalThis.indexedDB = new IDBFactory(); await resetTestAccount(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("takes the name and calories from the catalog when the phone has no copy", async () => {
  answer(34);
  const seeded = await seededDraft(draft());
  expect(seeded.name).toBe("Rolled oats");
  expect((await provisionalNutrients([seeded], 1, null)).perServing.energy_kcal).toBe(380);
});

it("keeps the placeholder when the catalog only has a newer revision than the saved one", async () => {
  answer(35);
  expect(await seededDraft(draft())).toEqual(draft());
});

it("keeps the placeholder offline", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  expect(await seededDraft(draft())).toEqual(draft());
});

it("keeps the placeholder when the account changes while the food is read", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { bindAccount(B); return Response.json(detail(34)); }));
  expect(await seededDraft(draft())).toEqual(draft());
});

const oats = (seq: number, revision: number) => ({ seq, food_ref_id: "ref-oats", qty: 1, unit: "g", grams: 100, state: "raw",
  food_revision_id: revision });
const sheet = (items: Record<string, unknown>[]) =>
  renderHook(() => useRecipeSheet({ recipe: { id: "r", name: "Oats", servings: 1, yield_grams: null, items } as unknown as RecipeRow, onSaved: () => {} }));

it("gives two lines of one food only the calories of their own revision", async () => {
  answer(34);
  const { result } = sheet([oats(1, 34), oats(2, 33)]);
  await waitFor(() => expect(result.current.items.map((i) => i.name)).toEqual(["Rolled oats", "Saved food"]));
  expect(result.current.items.map((i) => i.per100g)).toEqual([{ energy_kcal: 380 }, null]);
});

it.each([["older first", [33, 34]], ["newer first", [34, 33]]])(
  "leaves the total unknown when one of two lines of a food has no calories, %s", async (_, revisions) => {
    await putRevision({ revision_id: 34, catalog_food_id: 12, description: "Rolled oats", brand: null, source: "off",
      version_label: "off-1", per_100g: Object.fromEntries(TRACKED_MACROS.map((c) => [c, 380])), portions: [],
      cached_at: new Date().toISOString() });
    const lines = revisions.map((r, i) => draftFromWire(oats(i + 1, r)));
    const total = await provisionalNutrients(lines, 1, null);
    expect([total.perServing.energy_kcal, total.coverage]).toEqual([380, 0.5]);
    expect(total.nutritionComplete).toBe(false);
  });

it("does not hold back a saved name while another food is still being read", async () => {
  await putRevision({ revision_id: 7, catalog_food_id: 7, description: "Milk", brand: null, source: "off", version_label: "off-1",
    per_100g: {}, portions: [], cached_at: new Date().toISOString() });
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
  const { result } = sheet([{ ...oats(1, 7), food_ref_id: "ref-milk" }, oats(2, 34)]);
  await waitFor(() => expect(result.current.items[0].name).toBe("Milk"));
});

// @vitest-environment jsdom
/** A recipe built on another device names its catalog ingredients on a phone that never cached them. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindAccount } from "@/lib/device/account";
import { draftFromWire, seededDraft } from "@/lib/recipes/use-recipe-sheet";
import { provisionalNutrients } from "@/lib/recipes-client";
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
afterEach(() => { vi.unstubAllGlobals(); });

it("takes the name and calories from the catalog when the phone has no copy", async () => {
  answer(34);
  const seeded = await seededDraft(draft());
  expect(seeded.name).toBe("Rolled oats");
  expect((await provisionalNutrients([seeded], 1, null)).perServing.energy_kcal).toBe(380);
});

it("does not use the calories of a newer revision for the saved one", async () => {
  answer(35);
  expect(await seededDraft(draft())).toMatchObject({ name: "Rolled oats", per100g: null });
});

it("keeps the placeholder offline", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  expect(await seededDraft(draft())).toEqual(draft());
});

it("keeps the placeholder when the account changes while the food is read", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { bindAccount(B); return Response.json(detail(34)); }));
  expect(await seededDraft(draft())).toEqual(draft());
});

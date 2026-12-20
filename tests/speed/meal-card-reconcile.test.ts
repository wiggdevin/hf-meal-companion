/** Meal-mode optimistic cards share item ids with the commit request so reconcileEntry joins every item. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mealEntryItems } from "@/lib/log/meal-card";
import { buildMealCommitRequest, localDateOf } from "@/lib/log-client";
import { commitLogEntry, reconcileEntry } from "@/lib/log-commit-client";
import { getDay } from "@/lib/store";
import type { LoggedFood } from "@/lib/types";
import { ALT_ID, AT, AT_ISO, ENTRY_ID, EXTRA_ID, ITEM_ID, REF_ID, jsonFetch, makeItem, makeRevision } from "./_fixtures";
import { resetSpeedEnv } from "./_harness";

vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  }),
}));

const DATE = localDateOf(AT);
const TOTALS = { local_date: DATE, nutrients: [], micro_coverage_pct: 0 };
const REVISION = makeRevision({
  catalog_food_id: 7, description: "Bread", brand: null, source: "fdc_branded", version_label: "v1",
  per_100g: { energy_kcal: 265 }, portions: [],
});
const MACROS = { kcal: 239, protein: 8, carbs: 45, fat: 3 };
const COMPONENT: LoggedFood = {
  id: EXTRA_ID, foodId: "catalog:7", name: "Bread", portionLabel: "90 g", qty: 90, grams: 90, macros: MACROS, at: AT_ISO,
  items: [makeItem({ grams: 90, qty: 90, foodId: "catalog:7", name: "Bread", portionLabel: "90 g", macros: MACROS })],
};
const CATALOG_ITEMS = [{
  entryId: EXTRA_ID, itemId: ITEM_ID, foodRefId: REF_ID, revision: REVISION, grams: 90, qty: 90, unit: "g", portionId: null,
}];
const mealReq = () => buildMealCommitRequest({ entryId: ENTRY_ID, eatenAt: AT, tz: "UTC", slot: "meal-2", items: CATALOG_ITEMS });

beforeEach(async () => { await resetSpeedEnv(); });

describe("mealEntryItems and meal reconciliation", () => {
  it("carries the same item ids the commit sends", () => {
    expect(mealEntryItems([COMPONENT], CATALOG_ITEMS).map((i) => i.id)).toEqual(mealReq().items.map((i) => i.id));
  });
  it("keeps the extra's own id for unmapped or bundled extras", () => {
    const twoItems: LoggedFood = { ...COMPONENT, items: [COMPONENT.items![0], { ...COMPONENT.items![0], id: ALT_ID }] };
    expect(mealEntryItems([twoItems], []).map((i) => i.id)).toEqual([EXTRA_ID]);
    expect(mealEntryItems([{ ...COMPONENT, id: "local-1", items: undefined }], []).map((i) => i.id)).toEqual(["local-1"]);
  });
  it("reconciles every item of a two-food meal", () => {
    const secondExtra = "ffffffff-5555-4555-8555-555555555555";
    const second: LoggedFood = {
      ...COMPONENT, id: secondExtra, name: "Butter", grams: 50,
      items: [{ ...COMPONENT.items![0], id: ALT_ID, grams: 50, name: "Butter" }],
    };
    const rows = [...CATALOG_ITEMS, { ...CATALOG_ITEMS[0], entryId: secondExtra, itemId: ALT_ID, grams: 50, qty: 50 }];
    const card: LoggedFood = {
      id: ENTRY_ID, foodId: "meal", name: "Toast", portionLabel: "2 items", qty: 1, grams: 140, macros: MACROS, at: AT_ISO,
      items: mealEntryItems([COMPONENT, second], rows),
    };
    const patch = reconcileEntry(card, {
      status: "ok", entry_id: ENTRY_ID, rev: 1, items: [{ id: ITEM_ID, grams: 118 }, { id: ALT_ID, grams: 62 }], totals: TOTALS,
    } as never);
    expect(patch.items?.map((i) => i.grams)).toEqual([118, 62]);
  });
  it("marks a card partial, clears it on clean judgement, and leaves it alone with no items (#21)", () => {
    const card: LoggedFood = { ...COMPONENT, id: ENTRY_ID, items: undefined };
    const result = { status: "ok", entry_id: ENTRY_ID, rev: 1, items: [{ id: ITEM_ID, grams: 100 }], totals: TOTALS };
    const patch = reconcileEntry(card, {
      ...result, partial_nutrition: [{ path: "items.0", food_ref_id: "ref", coverage: 0.5 }],
    } as never);
    expect(patch.nutritionPartial).toBe(true);
    expect(patch.flags).toBeUndefined();
    const cleared = reconcileEntry({ ...card, nutritionPartial: true }, result as never);
    expect("nutritionPartial" in cleared).toBe(true);
    expect({ ...card, nutritionPartial: true, ...cleared }.nutritionPartial).toBeUndefined();
    expect("nutritionPartial" in reconcileEntry(card, { ...result, items: [] } as never)).toBe(false);
  });
  it("takes grams, snapshot and off-plan flag onto a committed meal card", async () => {
    const card: LoggedFood = {
      id: ENTRY_ID, foodId: "meal", name: "Toast", portionLabel: "1 item", qty: 1, grams: 90, macros: MACROS, at: AT_ISO,
      items: mealEntryItems([COMPONENT], CATALOG_ITEMS),
    };
    const body = {
      status: "ok", entry_id: ENTRY_ID, rev: 1, totals: TOTALS,
      items: [{ id: ITEM_ID, grams: 100, snapshot: { energy_kcal: { amount: 265 } } }],
      flagged: [{ path: "items.0", message: "blocked:allergen:gluten" }],
    };
    await commitLogEntry(mealReq(), { fetchImpl: jsonFetch(200, body), optimistic: { date: DATE, entry: card } });
    expect(getDay(DATE)?.extras?.[0]).toMatchObject({
      flags: ["gluten"], items: [{ grams: 100, snapshot: { energy_kcal: { amount: 265 } } }],
    });
  });
});

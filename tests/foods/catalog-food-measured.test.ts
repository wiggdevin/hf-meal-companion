import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";

const upserts: Record<string, unknown>[] = [];
let detailPer100g: Record<string, { amount: number | null; unit: string }> = {};
vi.mock("@/lib/catalog-client", () => ({
  getFoodDetail: async () => ({ kind: "ok", detail: { description: "Chicken, breast, raw", per100g: detailPer100g } }),
}));
vi.mock("@/lib/foods/prefs-client", () => ({
  setFoodMembership: async () => null, saveFoodRole: async () => "saved", foodRefsFor: async () => ({ userRefId: "ref-1" }),
}));
vi.mock("@/lib/supabase/client", () => {
  const single = (d: unknown) => ({ single: async () => ({ data: d, error: null }) });
  const eq = (d: unknown): Record<string, unknown> => ({ eq: () => eq(d), ...single(d) });
  return { browserClient: () => ({
    from: (t: string) => ({
      upsert: (r: Record<string, unknown>) => { upserts.push(r); return { select: () => single({ rev: 1 }) }; },
      select: () => eq(t === "food_refs" ? { id: "ref-1" } : { rev: 1, status: "eats", note: null, no_cook: false }),
    }),
    rpc: async () => ({ data: { status: "applied", rev: 2 }, error: null }),
  }) };
});
import { addCatalogFood } from "@/components/add-food/catalog-food";
import { accountFoodKcalPer100g, accountFoodPer100g } from "@/lib/catalog/account-food-nutrients";
import { resetTestAccount } from "@/tests/helpers/account";

const g = (a: number | null) => ({ amount: a, unit: "g" }); const kcal = (a: number | null) => ({ amount: a, unit: "kcal" });
beforeEach(async () => { globalThis.indexedDB = new IDBFactory(); upserts.length = 0; await resetTestAccount(); });

it("accountFoodPer100g/Kcal and addCatalogFood store only measured codes and pick reported energy first", async () => {
  expect([
    accountFoodPer100g({ energy_kcal_calc: kcal(120), protein: g(22.5), carbohydrate: g(0), fat_total: g(2.6) }),
    accountFoodPer100g({ energy_kcal: kcal(null), protein: g(-1), carbohydrate: { amount: Number.NaN } }),
    accountFoodPer100g({ energy_kcal: kcal(0), protein: g(0), carbohydrate: g(0), fat_total: g(0) }),
    accountFoodKcalPer100g({ energy_kcal: 165, energy_kcal_calc: 150 }),
    accountFoodKcalPer100g({ energy_kcal_calc: 120 }), accountFoodKcalPer100g({ protein: 3 }),
  ]).toEqual([
    { energy_kcal_calc: 120, protein: 22.5, carbohydrate: 0, fat_total: 2.6 }, {},
    { energy_kcal: 0, protein: 0, carbohydrate: 0, fat_total: 0 }, 165, 120, null,
  ]);
  for (const [cid, rev, input, stored, ek, unm, unk] of [
    [42, 900, { energy_kcal_calc: kcal(120), protein: g(22.5), carbohydrate: g(0), fat_total: g(2.6) },
      { energy_kcal_calc: 120, protein: 22.5, carbohydrate: 0, fat_total: 2.6 }, 1.2, undefined, undefined],
    [43, 901, { energy_kcal: kcal(52), carbohydrate: g(13.8), protein: g(null) },
      { energy_kcal: 52, carbohydrate: 13.8 }, 0.52, ["protein", "fat"], undefined],
    [44, 902, {}, {}, undefined, undefined, true],
  ] as const) {
    upserts.length = 0; detailPer100g = input as Record<string, { amount: number | null; unit: string }>;
    const food = await addCatalogFood(cid, rev);
    expect((upserts.find((r) => r.kind === "custom") as { per_100g: Record<string, number> }).per_100g).toEqual(stored);
    if (ek === undefined) expect(food.kcalPerUnit).toBeUndefined(); else expect(food.kcalPerUnit).toBeCloseTo(ek, 10);
    if (unm) expect(food.unmeasured).toEqual([...unm]); if (unk) expect(food.nutritionUnknown).toBe(true);
  }
});

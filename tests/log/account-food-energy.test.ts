/** W004 (A156): account foods keep measured/calc energy, omit unmeasured macros, and display matching kcal. */
import { describe, expect, it } from "vitest";
import { servingOfFood } from "@/lib/catalog/serving";
import { dbFood, mineAsDb } from "@/lib/food-db";
import { foodKcalPerUnit, omitUnmeasured, withPerUnit, type Food } from "@/lib/foods";
import { per100gFromBundled } from "@/lib/foods/adopt-client";
import { kcalPer100Label } from "@/lib/foods/display";
import { accountPer100g, accountPerUnit, sheetPreview } from "@/lib/log/picked-commit";
import { foodsFromSyncRows } from "@/lib/store";
import { perUnitTo100g } from "@/lib/units";

const AT = "2026-11-02T17:00:00.000Z", ID = "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa", REF = "22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const sf = (name: string, per_100g: Record<string, unknown>, extra: Record<string, unknown> = {}, role = "carb") =>
  foodsFromSyncRows([{ id: ID, name, deleted_at: null, per_100g, ...extra }],
    [{ food_ref_id: REF, status: "eats", role, updated_at: AT }], [{ id: REF, user_food_id: ID }])[ID];
const wine = () => { const s = dbFood("red-wine"); if (!s) throw new Error("missing red-wine"); return sf(s.name, per100gFromBundled(s)); };
const pk = (source: "account" | "bundled", foodId: string, grams: number, food?: Food) => ({
  source, ...(food ? { food } : {}),
  card: { id: "g", foodId, name: food?.name ?? "Red wine", portionLabel: `${grams} g`,
    qty: source === "account" ? grams : 1, grams, macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, at: AT },
}) as Parameters<typeof sheetPreview>[0];

describe("account food energy (W004)", () => {
  it("preserves measured/calc energy, drops on edit, guards pre-W004 zeros, omits unmeasured macros", () => {
    const w = wine();
    const typed: Food = { id: "pasta", name: "Pasta", role: "carb", unit: "g",
      perUnit: { protein: 0.05, carbs: 0.3, fat: 0.01 }, status: "eats", updatedAt: AT };
    const stock = sf("Stock", { energy_kcal_calc: 80 });
    const juice = sf("Apple juice", { energy_kcal: 52, carbohydrate: 13.8 });
    const editedJuice = withPerUnit(juice, { ...juice.perUnit, protein: 0.002 });
    const water = sf("Water", { energy_kcal: 0, protein: 0, carbohydrate: 0, fat_total: 0 });
    expect([
      w.kcalPerUnit, foodKcalPerUnit(w), accountPer100g(w)?.per100g.energy_kcal, accountPerUnit(w)?.energy_kcal,
      sheetPreview(pk("account", w.id, 150, w)).macros.kcal, sheetPreview(pk("bundled", "red-wine", 150)).macros.kcal,
      perUnitTo100g(w.perUnit, 1, w.kcalPerUnit).energy_kcal, perUnitTo100g(w.perUnit, 1).energy_kcal,
      kcalPer100Label(w), servingOfFood(w).kcalPer100g, mineAsDb(w).per100g.kcal,
      accountPer100g(typed)?.per100g.energy_kcal, withPerUnit(w, { ...w.perUnit, carbs: 0.05 }).kcalPerUnit,
      withPerUnit(w, { ...w.perUnit }).kcalPerUnit,
      sf("Chicken", { energy_kcal: 0, protein: 22.5, carbohydrate: 0, fat_total: 2.6 }, {}, "protein").kcalPerUnit,
      water.kcalPerUnit, water.unmeasured,
      sf("Chicken", { energy_kcal_calc: 120, protein: 22.5, carbohydrate: 0, fat_total: 2.6 },
        { catalog_food_id: 7 }, "protein").kcalPerUnit,
      stock.nutritionUnknown, stock.kcalPerUnit, accountPer100g(stock)?.per100g, accountPerUnit(stock),
      juice.unmeasured, accountPer100g(juice)?.per100g, accountPerUnit(juice),
      omitUnmeasured(juice, perUnitTo100g(juice.perUnit, 1, juice.kcalPerUnit)),
      editedJuice.unmeasured, accountPer100g(editedJuice)?.per100g.fat_total,
    ]).toEqual([
      expect.closeTo(0.85, 10), expect.closeTo(0.85, 10), 85, 0.85, 128, 128, 85, Math.round(0.1 * 4 + 2.6 * 4),
      "85 kcal / 100 g", 85, expect.closeTo(85, 6), 149, undefined, expect.closeTo(0.85, 10), undefined, 0, undefined,
      expect.closeTo(1.2, 10), undefined, expect.closeTo(0.8, 10), { energy_kcal: 80 }, { energy_kcal: 0.8 },
      ["protein", "fat"], { energy_kcal: 52, carbohydrate: 13.8 }, { energy_kcal: 0.52, carbohydrate: 0.138 },
      { energy_kcal: 52, carbohydrate: 13.8 }, undefined, 0,
    ]);
  });
});

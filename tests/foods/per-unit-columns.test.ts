import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toRows } from "@/lib/catalog-client";
import { rowServingLine } from "@/lib/catalog/serving";
import { searchFoods } from "@/lib/food-db";
import { foodKcalPerUnit, type Food } from "@/lib/foods";
import { adoptUserFood } from "@/lib/foods/adopt-client";
import { isMissingPerUnitColumn } from "@/lib/foods/per-unit-columns";
import { syncFoodPref } from "@/lib/foods/prefs-client";
import { accountFoodRowId } from "@/lib/log/picked-commit";
import type { EligibleFoods } from "@/lib/server/eligible-foods";
import { foodsFromSyncRows, keepKnownNutrition } from "@/lib/store";
import { loadAccountFoodSnapshot } from "@/lib/sync/food-refs";
import { allOps } from "@/lib/sync/idb";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { makeFood } from "./_client_helpers";

let eligible: EligibleFoods;
vi.mock("@/lib/server/eligible-foods", () => ({ eligibleFoods: vi.fn(async () => eligible) }));
const { foodsFor } = await import("@/lib/server/day-context");
const { mealSnapshotParts } = await import("@/lib/server/meal-snapshot");

const BAR = makeFood({ id: "test-trail-bar", name: "Test trail bar", unit: "whole",
  perUnit: { protein: 10, carbs: 30, fat: 6 }, updatedAt: "2026-12-08T00:00:00.000Z" });
const PER_UNIT = { energy_kcal: 214, protein: 10, carbohydrate: 30, fat_total: 6 };
const PGRST204 = { code: "PGRST204", message: "Could not find the 'per_unit' column of 'user_foods' in the schema cache" };
const baseRow = (id: string, extra: Row = {}): Row => ({ id, user_id: TEST_USER, name: BAR.name, kind: "custom", rev: 1,
  per_100g: {}, catalog_food_id: null, deleted_at: null, note: null, created_at: "2026-12-08T17:00:00Z", ...extra });
const withoutMigration = (client: SupabaseClient) => {
  const refused: string[] = [];
  const fail = (error: Record<string, unknown>) => {
    const c: Record<string, unknown> = new Proxy({}, { get: (_t, k) => k === "then"
      ? (r: (v: unknown) => unknown, j?: (e: unknown) => unknown) => Promise.resolve({ data: null, error }).then(r, j) : () => c });
    return c;
  };
  const from = (t: string) => {
    const b = (client.from as unknown as (t: string) => Record<string, (...a: unknown[]) => unknown>)(t);
    const { select, upsert } = b;
    b.select = (cols?: unknown) => /\bper_unit\b/.test(String(cols ?? "")) ? (refused.push(`${t}:select`), fail({
      code: "42703", message: `column ${t === "food_refs" ? "user_foods_1" : t}.unit does not exist` })) : select(cols);
    b.upsert = (v: unknown, o?: unknown) => v && typeof v === "object" && "per_unit" in v
      ? (refused.push(`${t}:upsert`), fail(PGRST204)) : upsert(v, o);
    return b;
  };
  return { client: { ...client, from } as unknown as SupabaseClient, refused };
};

beforeEach(async () => { await resetTestAccount(); });

describe("per-unit columns deploy window and search rows", () => {
  it.each([
    [{ code: "42703", message: "column user_foods.unit does not exist" }, true],
    [new Error("column user_foods_1.per_unit does not exist"), true], [PGRST204, true],
    [{ code: "42703", message: "column user_foods.bogus does not exist" }, false],
    [{ code: "42501", message: "permission denied" }, false], [null, false],
  ])("isMissingPerUnitColumn(%j) -> %s", (err, exp) => { expect(isMissingPerUnitColumn(err)).toBe(exp); });

  it("falls back cleanly across snapshot load, adoptUserFood, and syncFoodPref", async () => {
    const h = await resetTestAccount(); const rowId = await accountFoodRowId(BAR, h);
    const old = withoutMigration(fakeDb({ user_foods: [baseRow(rowId)] }).client);
    const snap = await loadAccountFoodSnapshot(h, old.client);
    expect([old.refused, snap.foods.map((r) => r.id)]).toEqual([["user_foods:select"], [rowId]]);
    const proj = foodsFromSyncRows(snap.foods, snap.prefs, snap.refs);
    expect(proj[rowId].nutritionUnknown).toBe(true);
    const kept = keepKnownNutrition(proj, { [BAR.id]: BAR }, new Map([[rowId, BAR.id]]));
    expect([kept[rowId], foodKcalPerUnit(kept[rowId])]).toMatchObject([{ id: rowId, unit: "whole", perUnit: BAR.perUnit }, 214]);
    const mig = await loadAccountFoodSnapshot(h, fakeDb({ user_foods: [baseRow("row-1", { unit: "whole",
      per_unit: PER_UNIT })] }).client);
    expect(foodKcalPerUnit(foodsFromSyncRows(mig.foods, mig.prefs, mig.refs)["row-1"])).toBe(214);

    const written: Row[] = [];
    const adoptClient = {
      from: () => ({ upsert: (row: Row) => ({ select: () => ({ single: async () => "per_unit" in row
        ? { data: null, error: PGRST204 } : (written.push(row), { data: { rev: 1 }, error: null }) }) }) }),
      rpc: async () => ({ data: "dddddddd-0000-4000-8000-000000000002", error: null }),
    } as unknown as SupabaseClient;
    expect(await adoptUserFood({ id: "eeeeeeee-0000-4000-8000-000000000001", name: BAR.name, per100g: {},
      unit: "whole", perUnit: PER_UNIT }, { client: adoptClient, account: h })).toBe("dddddddd-0000-4000-8000-000000000002");
    expect(written[0]).toMatchObject({ name: BAR.name, per_100g: {} });
    expect(written[0]).not.toHaveProperty("unit");

    const tried: Row[] = []; const prefRow = "eeeeeeee-0000-4000-8000-000000000003";
    const prefClient = {
      from: (t: string) => {
        let up: Row | null = null; const c: Record<string, unknown> = {};
        for (const m of ["select", "eq", "in", "is", "order", "limit", "range", "not", "gt", "gte", "lte"]) c[m] = () => c;
        c.upsert = (row: Row) => { up = row; tried.push(row); return c; };
        c.maybeSingle = async () => t !== "user_foods" || !up ? { data: null, error: null }
          : "per_unit" in up ? { data: null, error: PGRST204 } : { data: { id: up.id, catalog_food_id: null, rev: 1 }, error: null };
        c.single = c.maybeSingle;
        c.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
        return c;
      },
      rpc: async (n: string) => ({ data: n === "get_or_create_food_ref" ? "dddddddd-0000-4000-8000-000000000003" : null, error: null }),
    } as unknown as SupabaseClient;
    await syncFoodPref(BAR, { supabase: prefClient, account: h, userFoodId: prefRow });
    expect(tried).toMatchObject([{ id: prefRow, unit: "whole", per_unit: PER_UNIT },
      { id: prefRow, name: BAR.name, per_100g: {} }]);
    expect(tried[1]).not.toHaveProperty("unit");
    expect((await allOps(h)).filter((op) => op.entity === "food_membership")).toHaveLength(1);
  });

  it("loads coach foods, meal snapshots, and search serving lines without stand-in weights", async () => {
    const row = baseRow("row-1", { unit: "whole", per_unit: PER_UNIT });
    const mig = await foodsFor(fakeDb({ user_foods: [row] }).client, TEST_USER);
    expect([mig["row-1"].unit, mig["row-1"].perUnit, mig["row-1"].nutritionUnknown, foodKcalPerUnit(mig["row-1"])])
      .toEqual(["whole", BAR.perUnit, undefined, 214]);
    expect((await foodsFor(fakeDb({ user_foods: [baseRow("row-2", { name: "Mystery snack" })] }).client, TEST_USER))
      ["row-2"].nutritionUnknown).toBe(true);
    const oldCoach = withoutMigration(fakeDb({ user_foods: [row] }).client);
    expect([Object.keys(await foodsFor(oldCoach.client, TEST_USER)), oldCoach.refused])
      .toEqual([["row-1"], ["user_foods:select"]]);

    const tables = () => ({
      food_refs: [
        { id: "ref-1", kind: "user", catalog_food_id: null, user_food_id: "row-1", user_foods: { ...row, catalog_food_id: null } },
        { id: "ref-2", kind: "user", catalog_food_id: null, user_food_id: "row-2",
          user_foods: baseRow("row-2", { name: "Mystery snack" }) },
      ],
      user_food_prefs: [], user_settings: [], catalog_food_revisions: [], log_entries: [], log_items: [],
    });
    eligible = { eligibleRefIds: ["ref-1", "ref-2"], eligibleFoodIds: ["row-1", "row-2"],
      eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1, preferenceFlags: [] };
    const now = new Date("2026-12-08T15:00:00Z");
    const parts = await mealSnapshotParts(fakeDb(tables()).client, TEST_USER, now);
    expect(parts.rows.find((r) => r.id === "row-1")!.food).toMatchObject({ unit: "whole", perUnit: BAR.perUnit });
    expect([parts.rows.find((r) => r.id === "row-1")!.food.nutritionUnknown,
      parts.rows.find((r) => r.id === "row-2")!.food.nutritionUnknown]).toEqual([undefined, true]);
    const oldSnap = withoutMigration(fakeDb(tables()).client);
    expect([(await mealSnapshotParts(oldSnap.client, TEST_USER, now)).rows.map((r) => r.id).sort(), oldSnap.refused])
      .toEqual([["row-1", "row-2"], ["food_refs:select"]]);

    const line = (food: Food) => rowServingLine(
      toRows({ kind: "offline", hits: searchFoods(food.name, { [food.id]: food }), reason: "no_catalog" })
        .find((x) => x.offlineFoodId === food.id)!, { [food.id]: food });
    expect([line(BAR), line({ ...BAR, id: "p", name: "Test tuna snack", unit: "pouch", perUnit: { protein: 17, carbs: 0, fat: 1 } }),
      line({ ...BAR, id: "m", name: "Mystery snack", unit: "g", perUnit: { protein: 0, carbs: 0, fat: 0 }, nutritionUnknown: true })])
      .toEqual(["1 each · 214 kcal", "1 pouch · 77 kcal", "No nutrition yet"]);
  });
});

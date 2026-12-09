/**
 * E2E-1 follow-up (Sol review of PR #299).
 *
 * - Deploy order: production migrations are applied after merge, so a build can meet a database
 *   without `user_foods.unit` / `per_unit`. Every read and write that names them falls back to the
 *   old columns on exactly that refusal, so food sync keeps working for every account meanwhile.
 * - The server readers (the coach's day context, the meal snapshot) read a food's per-unit numbers,
 *   so the coach does not see a label food as nutrition-unknown or as zero macros.
 * - The food search rows state their own food from the food itself: no stand-in gram weight
 *   ("1 each (100 g)"), and a food with no nutrition at all says so, never "0 kcal".
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Food } from "@/lib/foods";
import type { EligibleFoods } from "@/lib/server/eligible-foods";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

let eligible: EligibleFoods;
vi.mock("@/lib/server/eligible-foods", () => ({ eligibleFoods: vi.fn(async () => eligible) }));

const { adoptUserFood } = await import("@/lib/foods/adopt-client");
const { syncFoodPref } = await import("@/lib/foods/prefs-client");
const { allOps } = await import("@/lib/sync/idb");
const { isMissingPerUnitColumn } = await import("@/lib/foods/per-unit-columns");
const { accountFoodRowId } = await import("@/lib/log/picked-commit");
const { loadAccountFoodSnapshot } = await import("@/lib/sync/food-refs");
const { foodsFromSyncRows, keepKnownNutrition } = await import("@/lib/store");
const { foodsFor } = await import("@/lib/server/day-context");
const { mealSnapshotParts } = await import("@/lib/server/meal-snapshot");
const { toRows } = await import("@/lib/catalog-client");
const { searchFoods } = await import("@/lib/food-db");
const { rowServingLine } = await import("@/lib/catalog/serving");
const { foodKcalPerUnit } = await import("@/lib/foods");

/** 10 P / 30 C / 6 F for "1 each": 214 kcal. No gram weight is known. */
const BAR: Food = {
  id: "test-trail-bar", name: "Test trail bar", role: "carb", unit: "whole",
  perUnit: { protein: 10, carbs: 30, fat: 6 }, status: "eats", updatedAt: "2026-12-08T00:00:00.000Z",
};
const PER_UNIT = { energy_kcal: 214, protein: 10, carbohydrate: 30, fat_total: 6 };

/**
 * The client of a database without migration 20270110120000: any select or write that names
 * `unit` / `per_unit` is refused the way PostgREST refuses it (42703 on a read, PGRST204 on a write).
 */
function withoutMigration(client: SupabaseClient): { client: SupabaseClient; refused: string[] } {
  const refused: string[] = [];
  const refusal = (error: Record<string, unknown>) => {
    const chain: Record<string, unknown> = new Proxy({}, { get: (_t, key) => key === "then"
      ? (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve({ data: null, error }).then(resolve, reject)
      : () => chain });
    return chain;
  };
  const from = (table: string) => {
    const builder = (client.from as unknown as (t: string) => Record<string, (...a: unknown[]) => unknown>)(table);
    const select = builder.select;
    const upsert = builder.upsert;
    builder.select = (columns?: unknown) => {
      if (/\bper_unit\b/.test(String(columns ?? ""))) {
        refused.push(`${table}:select`);
        return refusal({ code: "42703", message: `column ${table === "food_refs" ? "user_foods_1" : table}.unit does not exist` });
      }
      return select(columns);
    };
    builder.upsert = (values: unknown, opts?: unknown) => {
      if (values && typeof values === "object" && "per_unit" in values) {
        refused.push(`${table}:upsert`);
        return refusal({ code: "PGRST204", message: "Could not find the 'per_unit' column of 'user_foods' in the schema cache" });
      }
      return upsert(values, opts);
    };
    return builder;
  };
  return { client: { ...client, from } as unknown as SupabaseClient, refused };
}

beforeEach(async () => {
  await resetTestAccount();
});

describe("the missing-column refusal", () => {
  it("matches PostgREST's refusals of the two columns, and nothing else", () => {
    expect(isMissingPerUnitColumn({ code: "42703", message: "column user_foods.unit does not exist" })).toBe(true);
    expect(isMissingPerUnitColumn(new Error("column user_foods_1.per_unit does not exist"))).toBe(true);
    expect(isMissingPerUnitColumn({ code: "PGRST204",
      message: "Could not find the 'per_unit' column of 'user_foods' in the schema cache" })).toBe(true);
    expect(isMissingPerUnitColumn({ code: "42703", message: "column user_foods.bogus does not exist" })).toBe(false);
    expect(isMissingPerUnitColumn({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isMissingPerUnitColumn(null)).toBe(false);
  });
});

describe("a database without migration 20270110120000 (merge before the migration)", () => {
  it("the food snapshot still loads, and the saved label food keeps its numbers by its proven row id", async () => {
    const h = await resetTestAccount();
    const rowId = await accountFoodRowId(BAR, h);
    // What the adoption wrote before the migration: the row without its unit or per-unit numbers.
    const db = fakeDb({ user_foods: [{ id: rowId, user_id: TEST_USER, name: BAR.name, kind: "custom", rev: 1,
      per_100g: {}, catalog_food_id: null, deleted_at: null, note: null, created_at: "2026-12-08T17:00:00Z" }] });
    const { client, refused } = withoutMigration(db.client);
    const snapshot = await loadAccountFoodSnapshot(h, client);
    expect(refused).toEqual(["user_foods:select"]);
    expect(snapshot.foods.map((row) => row.id)).toEqual([rowId]);
    const projected = foodsFromSyncRows(snapshot.foods, snapshot.prefs, snapshot.refs);
    expect(projected[rowId].nutritionUnknown).toBe(true);
    const kept = keepKnownNutrition(projected, { [BAR.id]: BAR }, new Map([[rowId, BAR.id]]));
    expect(kept[rowId]).toMatchObject({ id: rowId, unit: "whole", perUnit: BAR.perUnit });
    expect(foodKcalPerUnit(kept[rowId])).toBe(214);
  });

  it("the food snapshot reads unit and per_unit once the migration is in", async () => {
    const h = await resetTestAccount();
    const db = fakeDb({ user_foods: [{ id: "row-1", user_id: TEST_USER, name: BAR.name, kind: "custom", rev: 1,
      per_100g: {}, unit: "whole", per_unit: PER_UNIT, catalog_food_id: null, deleted_at: null, note: null,
      created_at: "2026-12-08T17:00:00Z" }] });
    const snapshot = await loadAccountFoodSnapshot(h, db.client);
    const food = foodsFromSyncRows(snapshot.foods, snapshot.prefs, snapshot.refs)["row-1"];
    expect(food).toMatchObject({ unit: "whole", perUnit: BAR.perUnit });
    expect(foodKcalPerUnit(food)).toBe(214);
  });

  it("an adoption writes the row without the two columns rather than failing", async () => {
    const h = await resetTestAccount();
    const written: Record<string, unknown>[] = [];
    const client = {
      from: () => ({
        upsert: (row: Record<string, unknown>) => ({ select: () => ({ single: async () => {
          if ("per_unit" in row) return { data: null, error: { code: "PGRST204",
            message: "Could not find the 'per_unit' column of 'user_foods' in the schema cache" } };
          written.push(row);
          return { data: { rev: 1 }, error: null };
        } }) }),
      }),
      rpc: async () => ({ data: "dddddddd-0000-4000-8000-000000000002", error: null }),
    } as unknown as SupabaseClient;
    const ref = await adoptUserFood({ id: "eeeeeeee-0000-4000-8000-000000000001", name: BAR.name, per100g: {},
      unit: "whole", perUnit: PER_UNIT }, { client, account: h });
    expect(ref).toBe("dddddddd-0000-4000-8000-000000000002");
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ name: BAR.name, per_100g: {} });
    expect(written[0]).not.toHaveProperty("unit");
  });

  it("the label save's pref path writes its row without the two columns rather than failing", async () => {
    const h = await resetTestAccount();
    const tried: Record<string, unknown>[] = [];
    const rowId = "eeeeeeee-0000-4000-8000-000000000003";
    const chain = (table: string): Record<string, unknown> => {
      let upserted: Record<string, unknown> | null = null;
      const self: Record<string, unknown> = {};
      for (const name of ["select", "eq", "in", "is", "order", "limit", "range", "not", "gt", "gte", "lte"]) {
        self[name] = () => self;
      }
      self.upsert = (row: Record<string, unknown>) => { upserted = row; tried.push(row); return self; };
      self.maybeSingle = async () => {
        if (table !== "user_foods" || !upserted) return { data: null, error: null };
        if ("per_unit" in upserted) return { data: null, error: { code: "PGRST204",
          message: "Could not find the 'per_unit' column of 'user_foods' in the schema cache" } };
        return { data: { id: upserted.id, catalog_food_id: null, rev: 1 }, error: null };
      };
      self.single = self.maybeSingle;
      self.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
      return self;
    };
    const client = {
      from: (table: string) => chain(table),
      rpc: async (name: string) => name === "get_or_create_food_ref"
        ? { data: "dddddddd-0000-4000-8000-000000000003", error: null } : { data: null, error: null },
    } as unknown as SupabaseClient;
    await syncFoodPref(BAR, { supabase: client, account: h, userFoodId: rowId });
    expect(tried).toHaveLength(2);
    expect(tried[0]).toMatchObject({ id: rowId, unit: "whole", per_unit: PER_UNIT });
    expect(tried[1]).toMatchObject({ id: rowId, name: BAR.name, per_100g: {} });
    expect(tried[1]).not.toHaveProperty("unit");
    expect((await allOps(h)).filter((op) => op.entity === "food_membership")).toHaveLength(1);
  });

  it("the coach's foods still load, and read per-unit numbers once the migration is in", async () => {
    const row: Row = { id: "row-1", user_id: TEST_USER, name: BAR.name, per_100g: {}, unit: "whole",
      per_unit: PER_UNIT, created_at: "2026-12-08T17:00:00Z", deleted_at: null };
    const migrated = await foodsFor(fakeDb({ user_foods: [row] }).client, TEST_USER);
    expect(migrated["row-1"]).toMatchObject({ unit: "whole", perUnit: BAR.perUnit });
    expect(migrated["row-1"].nutritionUnknown).toBeUndefined();
    expect(foodKcalPerUnit(migrated["row-1"])).toBe(214);
    // A row with no nutrition at all is unknown to the coach, never 0 kcal.
    const empty: Row = { id: "row-2", user_id: TEST_USER, name: "Mystery snack", per_100g: {},
      created_at: "2026-12-08T17:00:00Z", deleted_at: null };
    expect((await foodsFor(fakeDb({ user_foods: [empty] }).client, TEST_USER))["row-2"].nutritionUnknown).toBe(true);

    const { client, refused } = withoutMigration(fakeDb({ user_foods: [row] }).client);
    const old = await foodsFor(client, TEST_USER);
    expect(refused).toEqual(["user_foods:select"]);
    expect(Object.keys(old)).toEqual(["row-1"]);
  });

  it("the meal snapshot reads per-unit macros, never zeros, and still loads without the columns", async () => {
    const own = { id: "row-1", user_id: TEST_USER, name: BAR.name, per_100g: {}, catalog_food_id: null,
      unit: "whole", per_unit: PER_UNIT };
    const legacy = { id: "row-2", user_id: TEST_USER, name: "Mystery snack", per_100g: {}, catalog_food_id: null };
    const tables = () => ({
      food_refs: [
        { id: "ref-1", kind: "user", catalog_food_id: null, user_food_id: "row-1", user_foods: own },
        { id: "ref-2", kind: "user", catalog_food_id: null, user_food_id: "row-2", user_foods: legacy },
      ],
      user_food_prefs: [], user_settings: [], catalog_food_revisions: [], log_entries: [], log_items: [],
    });
    eligible = { eligibleRefIds: ["ref-1", "ref-2"], eligibleFoodIds: ["row-1", "row-2"],
      eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1, preferenceFlags: [] };
    const now = new Date("2026-12-08T15:00:00Z");
    const parts = await mealSnapshotParts(fakeDb(tables()).client, TEST_USER, now);
    const bar = parts.rows.find((row) => row.id === "row-1")!.food;
    expect(bar).toMatchObject({ unit: "whole", perUnit: BAR.perUnit });
    expect(bar.nutritionUnknown).toBeUndefined();
    // A row with no nutrition at all is unknown, not a food of zero macros.
    expect(parts.rows.find((row) => row.id === "row-2")!.food.nutritionUnknown).toBe(true);

    const { client, refused } = withoutMigration(fakeDb(tables()).client);
    const old = await mealSnapshotParts(client, TEST_USER, now);
    expect(refused).toEqual(["food_refs:select"]);
    expect(old.rows.map((row) => row.id).sort()).toEqual(["row-1", "row-2"]);
  });
});

describe("their own food in the search rows", () => {
  const line = (food: Food) => {
    const mine = { [food.id]: food };
    const rows = toRows({ kind: "offline", hits: searchFoods(food.name, mine), reason: "no_catalog" });
    const row = rows.find((r) => r.offlineFoodId === food.id);
    if (!row) throw new Error("no row");
    return rowServingLine(row, mine);
  };

  it("states a food with no unit weight per one unit, with no stand-in grams", () => {
    expect(line(BAR)).toBe("1 each · 214 kcal");
    // "pouch" stands in at 99 g, so a scaling slip would show here where 100 g would hide it.
    expect(line({ ...BAR, id: "test-pouch", name: "Test tuna snack", unit: "pouch",
      perUnit: { protein: 17, carbs: 0, fat: 1 } })).toBe("1 pouch · 77 kcal");
  });

  it("says a food with no nutrition at all has none, never 0 kcal", () => {
    expect(line({ ...BAR, id: "test-mystery", name: "Mystery snack", unit: "g",
      perUnit: { protein: 0, carbs: 0, fat: 0 }, nutritionUnknown: true })).toBe("No nutrition yet");
  });
});

/** E2E-1/E2E-6: unit-only label foods keep per_unit numbers through sync/re-log and share one row with pref sync. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { foodKcalPerUnit, type Food } from "@/lib/foods";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { resetFoodRefCache } from "@/lib/log-client";
import { resetTestAccount } from "@/tests/helpers/account";

const MINTED_REF = "dddddddd-0000-4000-8000-000000000002", ROW_ID = "eeeeeeee-0000-4000-8000-000000000001";
const spies = vi.hoisted(() => ({ commit: vi.fn(), syncPref: vi.fn(), adopt: vi.fn(), order: [] as string[] }));
vi.mock("@/lib/log-commit-client", async (o) => ({ ...await o<typeof import("@/lib/log-commit-client")>(), commitLogEntry: spies.commit }));
vi.mock("@/lib/foods/adopt-client", async (o) => {
  const actual = await o<typeof import("@/lib/foods/adopt-client")>();
  spies.adopt.mockImplementation(actual.adoptUserFood);
  return { ...actual, adoptUserFood: (...a: Parameters<typeof actual.adoptUserFood>) => spies.adopt(...a) };
});
vi.mock("@/lib/foods/prefs-client", async (o) => (
  { ...await o<typeof import("@/lib/foods/prefs-client")>(), syncFoodPref: spies.syncPref }));

import { labelCard, logLabelFood } from "@/components/LogFoodSheet.picks";
import { adoptUserFood, type AdoptableFood } from "@/lib/foods/adopt-client";
import { accountFoodRowId, preparePickedCommit } from "@/lib/log/picked-commit";
import { foodsFromSyncRows, keepKnownNutrition } from "@/lib/store";

const BAR: Food = { id: "test-trail-bar", name: "Test trail bar", role: "carb", unit: "whole",
  perUnit: { protein: 10, carbs: 30, fat: 6 }, status: "eats", updatedAt: "2026-12-08T00:00:00.000Z" };
const PER_UNIT = { energy_kcal: 214, protein: 10, carbohydrate: 30, fat_total: 6 };
const AT = new Date("2026-12-08T17:00:00.000Z"), LATER = new Date("2026-12-09T17:00:00.000Z"), UPDATED = "2026-12-08T17:00:01.000Z";
const client = (refusals = 0) => {
  const rows: Record<string, unknown>[] = [];
  let refused = 0;
  return { rows, client: {
    from: () => ({ upsert: (r: Record<string, unknown>) =>
      (rows.push(r), { select: () => ({ single: async () => ({ data: { rev: 1 }, error: null }) }) }) }),
    rpc: async () => refused++ < refusals ? { data: null, error: { code: "42501", message: "forbidden" } }
      : { data: MINTED_REF, error: null },
  } as unknown as SupabaseClient };
};
const sync = (row: Record<string, unknown>) =>
  Object.values(foodsFromSyncRows([{ ...row, deleted_at: null, updated_at: UPDATED }], [], []))[0];
const prep = (food: Food, at: Date, mint: (f: AdoptableFood) => Promise<string>) =>
  preparePickedCommit({ picks: [{ source: "account", food, card: labelCard(food, at) }], slot: "meal-1", at, mint });

beforeEach(async () => {
  await resetTestAccount(); resetFoodRefCache(); vi.clearAllMocks(); spies.order.length = 0;
  spies.commit.mockImplementation(async () => ({ status: "queued" }));
  spies.syncPref.mockImplementation(async () => { spies.order.push("syncFoodPref"); });
});

describe("label foods without gram weight (E2E-1/E2E-6)", () => {
  it("persists unit/per_unit through sync and re-logs at 214 kcal while guarding empty rows", async () => {
    expect(accountUnitGrams(BAR)).toBeNull();
    const mint = vi.fn(async (_f: AdoptableFood) => MINTED_REF);
    expect([(await prep(BAR, AT, mint)).status, mint.mock.calls.length]).toEqual(["ready", 1]);
    expect(mint.mock.calls[0][0]).toMatchObject({ name: BAR.name, per100g: {}, unit: "whole", perUnit: PER_UNIT });
    const c = client(), h = await resetTestAccount();
    expect(await adoptUserFood(mint.mock.calls[0][0], { client: c.client, account: h })).toBe(MINTED_REF);
    expect(c.rows).toEqual([expect.objectContaining({ per_100g: {}, unit: "whole", per_unit: PER_UNIT })]);
    const projected = sync(c.rows[0]);
    expect([projected, projected.nutritionUnknown, foodKcalPerUnit(projected)]).toEqual([
      expect.objectContaining({ name: BAR.name, unit: "whole", perUnit: BAR.perUnit }), undefined, 214]);
    expect(labelCard(projected, LATER).macros).toMatchObject({ kcal: 214, ...BAR.perUnit });
    const again = await prep(projected, LATER, mint);
    if (again.status !== "ready") throw new Error(again.status);
    expect(again.entry.macros.kcal).toBe(214);

    const rowId = await accountFoodRowId(BAR, h), catId = "aaaaaaaa-0000-4000-8000-0000000000c1";
    const empty = foodsFromSyncRows([{ id: rowId, name: BAR.name, per_100g: {}, deleted_at: null, updated_at: UPDATED }], [], []);
    const first = keepKnownNutrition(empty, { [BAR.id]: BAR }, new Map([[rowId, BAR.id]]));
    expect([empty[rowId].nutritionUnknown, first[rowId], first[rowId].nutritionUnknown])
      .toEqual([true, expect.objectContaining({ id: rowId, unit: "whole", perUnit: BAR.perUnit }), undefined]);
    expect(keepKnownNutrition(empty, first)[rowId]).toMatchObject({ unit: "whole", perUnit: BAR.perUnit });
    expect(keepKnownNutrition(empty, { [BAR.id]: { ...BAR, nutritionUnknown: true } }, new Map([[rowId, BAR.id]]))).toEqual(empty);
    const other = foodsFromSyncRows([{ id: catId, name: BAR.name, per_100g: {}, catalog_food_id: 9001,
      deleted_at: null, updated_at: UPDATED }], [], []);
    const kept = keepKnownNutrition(other, { [BAR.id]: BAR });
    expect([kept[catId].nutritionUnknown, foodKcalPerUnit(kept[catId])]).toEqual([true, 0]);
  });

  it("reuses the adopted row, rewrites only when refused, and orders pref sync after adopt", async () => {
    const mint = vi.fn(async (_f: AdoptableFood) => MINTED_REF);
    await prep(BAR, AT, mint);
    const adopted = mint.mock.calls[0][0], proj = sync({ id: adopted.id, name: BAR.name, per_100g: {},
      unit: "whole", per_unit: adopted.perUnit });
    expect(adopted.existing).toBeUndefined();
    resetFoodRefCache();
    await prep(proj, LATER, mint);
    const h = await resetTestAccount();
    expect([mint.mock.calls[1][0], await accountFoodRowId(BAR, h), await accountFoodRowId(proj, h)])
      .toEqual([expect.objectContaining({ id: adopted.id, existing: true }), adopted.id, adopted.id]);
    const c0 = client(), c1 = client(1);
    expect([await adoptUserFood({ id: ROW_ID, name: BAR.name, per100g: {}, existing: true }, { client: c0.client, account: h }),
      c0.rows.length]).toEqual([MINTED_REF, 0]);
    expect(await adoptUserFood({ id: ROW_ID, name: BAR.name, per100g: {}, unit: "whole", perUnit: { protein: 10 }, existing: true },
      { client: c1.client, account: h })).toBe(MINTED_REF);
    expect(c1.rows).toEqual([expect.objectContaining({ id: ROW_ID, unit: "whole" })]);

    resetFoodRefCache(); spies.adopt.mockClear(); spies.order.length = 0;
    spies.adopt.mockImplementationOnce(async () => (spies.order.push("adopt"), MINTED_REF));
    expect((await logLabelFood(BAR, "meal-1", AT)).kind).toBe("committed");
    await vi.waitFor(() => expect(spies.syncPref).toHaveBeenCalledTimes(1));
    expect([spies.syncPref.mock.calls[0], spies.order])
      .toEqual([[BAR, { account: h, userFoodId: (spies.adopt.mock.calls[0][0] as AdoptableFood).id }], ["adopt", "syncFoodPref"]]);
    spies.syncPref.mockClear(); spies.adopt.mockImplementationOnce(async () => MINTED_REF);
    spies.commit.mockImplementationOnce(async () => {
      await resetTestAccount("22222222-2222-4222-8222-222222222222");
      return { status: "owned_elsewhere" };
    });
    expect(await logLabelFood(BAR, "meal-1", AT)).toEqual({ kind: "stopped" });
    await new Promise((r) => setTimeout(r, 10));
    expect(spies.syncPref).not.toHaveBeenCalled();
  });
});

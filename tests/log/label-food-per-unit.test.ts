/**
 * E2E-1 and E2E-6 (real-browser audit 2026-12-08): a food typed from the label with a serving that
 * has no gram weight ("1 each").
 *
 * - E2E-1: the first log was right, but the saved `user_foods` row held `per_100g = {}` and nothing
 *   else, so the next sync pass turned the food into "1 g · 0 kcal" and a re-log added 0 kcal. The
 *   row now carries the food's unit and its per-unit numbers, the projection reads them back, and a
 *   server row with no nutrition never replaces a local food that has some.
 * - E2E-6: the label save ran `syncFoodPref` alongside the commit, and each minted its own row (and
 *   so its own ref and its own "eats" pref). The commit's adoption now goes first; the pref sync
 *   runs after it and reuses that row.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Food } from "@/lib/foods";
import { foodKcalPerUnit } from "@/lib/foods";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { resetFoodRefCache } from "@/lib/log-client";
import { resetTestAccount } from "@/tests/helpers/account";

const MINTED_REF = "dddddddd-0000-4000-8000-000000000002";
const spies = vi.hoisted(() => ({ commit: vi.fn(), syncPref: vi.fn(), adopt: vi.fn(), order: [] as string[] }));

vi.mock("@/lib/log-commit-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/log-commit-client")>();
  return { ...actual, commitLogEntry: spies.commit };
});
vi.mock("@/lib/foods/adopt-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/foods/adopt-client")>();
  spies.adopt.mockImplementation(actual.adoptUserFood);
  return { ...actual, adoptUserFood: (...args: Parameters<typeof actual.adoptUserFood>) => spies.adopt(...args) };
});
vi.mock("@/lib/foods/prefs-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/foods/prefs-client")>();
  return { ...actual, syncFoodPref: spies.syncPref };
});

import { labelCard, logLabelFood } from "@/components/LogFoodSheet.picks";
import { adoptUserFood, type AdoptableFood } from "@/lib/foods/adopt-client";
import { accountFoodRowId, preparePickedCommit } from "@/lib/log/picked-commit";
import { foodsFromSyncRows, keepKnownNutrition } from "@/lib/store";

/** 10 P / 30 C / 6 F for "1 each": 4×10 + 4×30 + 9×6 = 214 kcal. No gram weight is known. */
const BAR: Food = {
  id: "test-trail-bar", name: "Test trail bar", role: "carb", unit: "whole",
  perUnit: { protein: 10, carbs: 30, fat: 6 }, status: "eats", updatedAt: "2026-12-08T00:00:00.000Z",
};
const AT = new Date("2026-12-08T17:00:00.000Z");

/** A client that records the one `user_foods` upsert and answers the ref RPC. */
function recordingClient(refusals = 0) {
  const rows: Record<string, unknown>[] = [];
  let refused = 0;
  const client = {
    from: () => ({
      upsert: (row: Record<string, unknown>) => {
        rows.push(row);
        return { select: () => ({ single: async () => ({ data: { rev: 1 }, error: null }) }) };
      },
    }),
    rpc: async () => (refused++ < refusals
      ? { data: null, error: { code: "42501", message: "forbidden" } }
      : { data: MINTED_REF, error: null }),
  } as unknown as SupabaseClient;
  return { client, rows };
}

beforeEach(async () => {
  await resetTestAccount();
  resetFoodRefCache();
  vi.clearAllMocks();
  spies.order.length = 0;
  spies.commit.mockImplementation(async () => ({ status: "queued" }));
  spies.syncPref.mockImplementation(async () => { spies.order.push("syncFoodPref"); });
});

describe("a label food whose serving has no gram weight (E2E-1)", () => {
  it("has no known unit weight (the case under test)", () => {
    expect(accountUnitGrams(BAR)).toBeNull();
  });

  it("is adopted with its unit and its per-unit numbers", async () => {
    const mint = vi.fn(async (_food: AdoptableFood) => MINTED_REF);
    const prepared = await preparePickedCommit({ picks: [{ source: "account", food: BAR,
      card: labelCard(BAR, AT) }], slot: "meal-1", at: AT, mint });
    expect(prepared.status).toBe("ready");
    expect(mint).toHaveBeenCalledTimes(1);
    expect(mint.mock.calls[0][0]).toMatchObject({ name: "Test trail bar", per100g: {}, unit: "whole",
      perUnit: { energy_kcal: 214, protein: 10, carbohydrate: 30, fat_total: 6 } });
  });

  it("writes the unit and per-unit numbers on the user_foods row", async () => {
    const { client, rows } = recordingClient();
    const h = await resetTestAccount();
    const food: AdoptableFood = { id: "eeeeeeee-0000-4000-8000-000000000001", name: BAR.name, per100g: {},
      unit: "whole", perUnit: { energy_kcal: 214, protein: 10, carbohydrate: 30, fat_total: 6 } };
    expect(await adoptUserFood(food, { client, account: h })).toBe(MINTED_REF);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ per_100g: {}, unit: "whole",
      per_unit: { energy_kcal: 214, protein: 10, carbohydrate: 30, fat_total: 6 } });
  });

  it("keeps its per-unit kcal and macros through the sync projection, and a re-log adds 214 kcal", async () => {
    const mint = vi.fn(async (_food: AdoptableFood) => MINTED_REF);
    await preparePickedCommit({ picks: [{ source: "account", food: BAR, card: labelCard(BAR, AT) }],
      slot: "meal-1", at: AT, mint });
    const { client, rows } = recordingClient();
    const h = await resetTestAccount();
    await adoptUserFood(mint.mock.calls[0][0], { client, account: h });
    // The row exactly as the server stores it, read back by the next sync pass.
    const serverRow = { ...rows[0], deleted_at: null, updated_at: "2026-12-08T17:00:01.000Z" };
    const projected = Object.values(foodsFromSyncRows([serverRow], [], []))[0];
    expect(projected).toMatchObject({ name: "Test trail bar", unit: "whole",
      perUnit: { protein: 10, carbs: 30, fat: 6 } });
    expect(projected.nutritionUnknown).toBeUndefined();
    expect(foodKcalPerUnit(projected)).toBe(214);

    const relog = labelCard(projected, new Date("2026-12-09T17:00:00.000Z"));
    expect(relog.macros).toMatchObject({ kcal: 214, protein: 10, carbs: 30, fat: 6 });
    const again = await preparePickedCommit({ picks: [{ source: "account", food: projected, card: relog }],
      slot: "meal-1", at: new Date("2026-12-09T17:00:00.000Z"), mint });
    if (again.status !== "ready") throw new Error(again.status);
    expect(again.entry.macros.kcal).toBe(214);
  });

  it("a server row with no nutrition never replaces the local food it was written for", async () => {
    const h = await resetTestAccount();
    const rowId = await accountFoodRowId(BAR, h);
    const empty = foodsFromSyncRows([{ id: rowId, name: BAR.name, per_100g: {}, deleted_at: null,
      updated_at: "2026-12-08T17:00:01.000Z" }], [], []);
    expect(empty[rowId].nutritionUnknown).toBe(true);
    // The first pass after the save: the local food is still under its client id, and the row id
    // is the one the phone derives from it.
    const first = keepKnownNutrition(empty, { [BAR.id]: BAR }, new Map([[rowId, BAR.id]]));
    expect(first[rowId]).toMatchObject({ id: rowId, unit: "whole", perUnit: BAR.perUnit });
    expect(first[rowId].nutritionUnknown).toBeUndefined();
    // A later pass: the local food is already under the server id.
    expect(keepKnownNutrition(empty, first)[rowId]).toMatchObject({ unit: "whole", perUnit: BAR.perUnit });
    // A local food with no nutrition of its own changes nothing.
    const unknown = { ...BAR, nutritionUnknown: true };
    expect(keepKnownNutrition(empty, { [BAR.id]: unknown }, new Map([[rowId, BAR.id]]))).toEqual(empty);
  });

  it("never carries nutrition by name: a same-name catalog-linked row stays unknown", () => {
    // Sol: an unrelated catalog-linked row of the same name inherited the bar's 214 kcal.
    const other = foodsFromSyncRows([{ id: "aaaaaaaa-0000-4000-8000-0000000000c1", name: BAR.name,
      per_100g: {}, catalog_food_id: 9001, deleted_at: null, updated_at: "2026-12-08T17:00:01.000Z" }], [], []);
    const kept = keepKnownNutrition(other, { [BAR.id]: BAR });
    expect(kept["aaaaaaaa-0000-4000-8000-0000000000c1"].nutritionUnknown).toBe(true);
    expect(foodKcalPerUnit(kept["aaaaaaaa-0000-4000-8000-0000000000c1"])).toBe(0);
  });

  it("a re-log of the projected food is logged against its own row, and writes no new one", async () => {
    const mint = vi.fn(async (_food: AdoptableFood) => MINTED_REF);
    await preparePickedCommit({ picks: [{ source: "account", food: BAR, card: labelCard(BAR, AT) }],
      slot: "meal-1", at: AT, mint });
    const adopted = mint.mock.calls[0][0];
    expect(adopted.existing).toBeUndefined();
    // The next sync pass rebuilds the food under its row's id.
    const projected = Object.values(foodsFromSyncRows([{ id: adopted.id, name: BAR.name, per_100g: {},
      unit: "whole", per_unit: adopted.perUnit, deleted_at: null, updated_at: "2026-12-08T17:00:01.000Z" }], [], []))[0];
    resetFoodRefCache();
    const later = new Date("2026-12-09T17:00:00.000Z");
    await preparePickedCommit({ picks: [{ source: "account", food: projected, card: labelCard(projected, later) }],
      slot: "meal-1", at: later, mint });
    expect(mint).toHaveBeenCalledTimes(2);
    expect(mint.mock.calls[1][0]).toMatchObject({ id: adopted.id, existing: true });
    // The pref path names the same row.
    const h = await resetTestAccount();
    expect(await accountFoodRowId(BAR, h)).toBe(adopted.id);
    expect(await accountFoodRowId(projected, h)).toBe(adopted.id);
  });

  it("adopting an existing row asks for its ref and writes no row", async () => {
    const { client, rows } = recordingClient();
    const h = await resetTestAccount();
    expect(await adoptUserFood({ id: "eeeeeeee-0000-4000-8000-000000000001", name: BAR.name, per100g: {},
      existing: true }, { client, account: h })).toBe(MINTED_REF);
    expect(rows).toHaveLength(0);
  });

  it("writes the row again when the projected food's row is gone", async () => {
    // A stale phone: the row was removed elsewhere, so the ref call refuses it ("forbidden").
    const { client, rows } = recordingClient(1);
    const h = await resetTestAccount();
    const id = "eeeeeeee-0000-4000-8000-000000000001";
    expect(await adoptUserFood({ id, name: BAR.name, per100g: {}, unit: "whole", perUnit: { protein: 10 },
      existing: true }, { client, account: h })).toBe(MINTED_REF);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, unit: "whole" });
  });
});

describe("one label save, one user_foods row (E2E-6)", () => {
  it("syncs the pref once, after the commit adopted the food's row, to that row", async () => {
    // The commit's default mint is the module's `adoptUserFood` (default client): stand it in.
    spies.adopt.mockImplementationOnce(async () => {
      spies.order.push("adopt");
      return MINTED_REF;
    });
    const h = await resetTestAccount();
    const logged = await logLabelFood(BAR, "meal-1", AT);
    expect(logged.kind).toBe("committed");
    await vi.waitFor(() => expect(spies.syncPref).toHaveBeenCalledTimes(1));
    const adopted = spies.adopt.mock.calls[0][0] as AdoptableFood;
    expect(spies.syncPref.mock.calls[0][0]).toEqual(BAR);
    expect(spies.syncPref.mock.calls[0][1]).toEqual({ account: h, userFoodId: adopted.id });
    expect(spies.order).toEqual(["adopt", "syncFoodPref"]);
  });

  it("stops, and syncs no pref, when the account changes during the commit", async () => {
    spies.adopt.mockImplementationOnce(async () => MINTED_REF);
    // The commit lost its account mid-post: log-commit-client answers "owned elsewhere".
    spies.commit.mockImplementationOnce(async () => {
      await resetTestAccount("22222222-2222-4222-8222-222222222222");
      return { status: "owned_elsewhere" };
    });
    const logged = await logLabelFood(BAR, "meal-1", AT);
    expect(logged).toEqual({ kind: "stopped" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(spies.syncPref).not.toHaveBeenCalled();
  });
});

/**
 * E2E-1 and E2E-6 on the real migrated schema (migration 20270110120000_user_foods_per_unit): a
 * food typed from the label with a "1 each" serving (no gram weight), saved the way Today saves it
 * (the commit's adoption first, then the pref sync), as a fresh signed-in user.
 *
 * - One save leaves exactly one `user_foods` row and one `food_refs` row for the food (E2E-6), so
 *   the name-wide "eats" mark lands on one pref.
 * - A re-log of the food the sync pass projected, and its pref sync, still leave one row and one ref.
 * - That row keeps the unit and the per-unit numbers, and the next sync pass projects the food as
 *   "1 each · 214 kcal", not "1 g · 0 kcal" (E2E-1).
 */
import "../tenancy/local-only";
import "fake-indexeddb/auto";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { labelCard } from "@/components/LogFoodSheet.picks";
import type { AccountHandle } from "@/lib/device/account";
import { foodKcalPerUnit, type Food } from "@/lib/foods";
import { adoptUserFood } from "@/lib/foods/adopt-client";
import { syncFoodPref } from "@/lib/foods/prefs-client";
import { accountFoodRowId, preparePickedCommit } from "@/lib/log/picked-commit";
import { foodsFromSyncRows } from "@/lib/store";
import { loadAccountFoodSnapshot } from "@/lib/sync/food-refs";
import { allOps } from "@/lib/sync/idb";
import { resetTestAccount } from "../helpers/account";
import { adminClient, HAS_BRANCH, userClient, type TestUser } from "../helpers/supabase";

const BAR: Food = {
  id: "test-trail-bar", name: "Test trail bar", role: "carb", unit: "whole",
  perUnit: { protein: 10, carbs: 30, fat: 6 }, status: "eats", updatedAt: "2026-12-08T00:00:00.000Z",
};
const AT = new Date("2026-12-08T17:00:00.000Z");

describe.skipIf(!HAS_BRANCH)("a label food with no gram weight, on the migrated schema (E2E-1, E2E-6)", () => {
  let user: TestUser;
  let client: SupabaseClient;
  let h: AccountHandle;

  beforeAll(async () => {
    const email = `label-per-unit-${randomUUID()}@meal-companion.test`;
    const password = `pw-${randomUUID()}`;
    const { data, error } = await adminClient().auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) throw error ?? new Error("could not create the test user");
    user = { id: data.user.id, email, password };
    client = await userClient(user);
    h = await resetTestAccount(user.id);
  });

  afterAll(async () => {
    if (user) await adminClient().auth.admin.deleteUser(user.id);
  });

  it("one save leaves one row and one ref, and the row keeps the food's per-unit numbers", async () => {
    // Today's order (`logLabelFood`): the commit adopts the food's row, then the pref sync runs.
    const prepared = await preparePickedCommit({
      picks: [{ source: "account", food: BAR, card: labelCard(BAR, AT) }], slot: "meal-1", at: AT,
      account: h, mint: (food, account) => adoptUserFood(food, { client, account }),
    });
    expect(prepared.status).toBe("ready");
    await syncFoodPref(BAR, { supabase: client, account: h, userFoodId: await accountFoodRowId(BAR, h) });
    // The pref sync got as far as queueing its one name-wide mark: it found a row, it did not fail.
    expect((await allOps(h)).filter((op) => op.entity === "food_membership")).toHaveLength(1);

    const rows = await client.from("user_foods").select("id, per_100g, unit, per_unit")
      .eq("user_id", user.id).eq("name", BAR.name).is("deleted_at", null);
    expect(rows.error).toBeNull();
    expect(rows.data).toHaveLength(1);
    expect(rows.data?.[0]).toMatchObject({ per_100g: {}, unit: "whole",
      per_unit: { energy_kcal: 214, protein: 10, carbohydrate: 30, fat_total: 6 } });
    const refs = await client.from("food_refs").select("id").eq("user_food_id", rows.data?.[0].id);
    expect(refs.data).toHaveLength(1);

    const snapshot = await loadAccountFoodSnapshot(h, client);
    const foods = Object.values(foodsFromSyncRows(snapshot.foods, snapshot.prefs, snapshot.refs))
      .filter((food) => food.name === BAR.name);
    expect(foods).toHaveLength(1);
    expect(foods[0]).toMatchObject({ unit: "whole", perUnit: { protein: 10, carbs: 30, fat: 6 } });
    expect(foods[0].nutritionUnknown).toBeUndefined();
    expect(foodKcalPerUnit(foods[0])).toBe(214);
    expect(labelCard(foods[0], new Date("2026-12-09T17:00:00.000Z")).macros.kcal).toBe(214);
  });

  it("a re-log of the projected food, and its pref sync, add no second row or ref", async () => {
    const snapshot = await loadAccountFoodSnapshot(h, client);
    const projected = Object.values(foodsFromSyncRows(snapshot.foods, snapshot.prefs, snapshot.refs))
      .find((food) => food.name === BAR.name);
    if (!projected) throw new Error("the sync pass did not project the saved food");
    const later = new Date("2026-12-09T17:00:00.000Z");
    const prepared = await preparePickedCommit({
      picks: [{ source: "account", food: projected, card: labelCard(projected, later) }], slot: "meal-1", at: later,
      account: h, mint: (food, account) => adoptUserFood(food, { client, account }),
    });
    expect(prepared.status).toBe("ready");
    await syncFoodPref(projected, { supabase: client, account: h, userFoodId: await accountFoodRowId(projected, h) });

    const rows = await client.from("user_foods").select("id, unit, per_unit")
      .eq("user_id", user.id).eq("name", BAR.name).is("deleted_at", null);
    expect(rows.error).toBeNull();
    expect(rows.data).toHaveLength(1);
    expect(rows.data?.[0].id).toBe(projected.id);
    expect(rows.data?.[0]).toMatchObject({ unit: "whole", per_unit: { energy_kcal: 214 } });
    const refs = await client.from("food_refs").select("id").eq("user_food_id", projected.id);
    expect(refs.data).toHaveLength(1);
    // Both pref syncs name the same one name-wide mark.
    const marks = (await allOps(h)).filter((op) => op.entity === "food_membership");
    expect(new Set(marks.map((op) => op.entity_id)).size).toBe(1);
  });
});

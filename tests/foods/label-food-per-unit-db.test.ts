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
import { makeFood } from "./_client_helpers";

const BAR = makeFood({ id: "test-trail-bar", name: "Test trail bar", unit: "whole",
  perUnit: { protein: 10, carbs: 30, fat: 6 }, updatedAt: "2026-12-08T00:00:00.000Z" });
const AT = new Date("2026-12-08T17:00:00.000Z");

describe.skipIf(!HAS_BRANCH)("a label food with no gram weight, on the migrated schema (E2E-1, E2E-6)", () => {
  let user: TestUser; let client: SupabaseClient; let h: AccountHandle;
  const commit = async (food: Food, at: Date) => {
    const prep = await preparePickedCommit({ picks: [{ source: "account", food, card: labelCard(food, at) }], slot: "meal-1",
      at, account: h, mint: (f, account) => adoptUserFood(f, { client, account }) });
    expect(prep.status).toBe("ready");
    await syncFoodPref(food, { supabase: client, account: h, userFoodId: await accountFoodRowId(food, h) });
  };
  const projected = async () => {
    const s = await loadAccountFoodSnapshot(h, client);
    return Object.values(foodsFromSyncRows(s.foods, s.prefs, s.refs)).filter((f) => f.name === BAR.name);
  };
  const oneRow = async (cols: string) => {
    const r = await client.from("user_foods").select(cols).eq("user_id", user.id).eq("name", BAR.name).is("deleted_at", null);
    expect([r.error, r.data?.length]).toEqual([null, 1]);
    return r.data![0] as unknown as Record<string, unknown>;
  };

  beforeAll(async () => {
    const email = `label-per-unit-${randomUUID()}@meal-companion.test`; const password = `pw-${randomUUID()}`;
    const { data, error } = await adminClient().auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) throw error ?? new Error("could not create the test user");
    user = { id: data.user.id, email, password }; client = await userClient(user); h = await resetTestAccount(user.id);
  });
  afterAll(async () => { if (user) await adminClient().auth.admin.deleteUser(user.id); });

  it("one save and re-log leave one row, one ref, and preserved per-unit numbers", async () => {
    await commit(BAR, AT);
    expect((await allOps(h)).filter((op) => op.entity === "food_membership")).toHaveLength(1);
    const row = await oneRow("id, per_100g, unit, per_unit");
    expect(row).toMatchObject({ per_100g: {}, unit: "whole",
      per_unit: { energy_kcal: 214, protein: 10, carbohydrate: 30, fat_total: 6 } });
    expect((await client.from("food_refs").select("id").eq("user_food_id", row.id)).data).toHaveLength(1);
    const foods = await projected();
    expect(foods).toHaveLength(1);
    expect(foods[0]).toMatchObject({ unit: "whole", perUnit: BAR.perUnit });
    expect([foods[0].nutritionUnknown, foodKcalPerUnit(foods[0])]).toEqual([undefined, 214]);
    expect(labelCard(foods[0], new Date("2026-12-09T17:00:00.000Z")).macros.kcal).toBe(214);

    await commit(foods[0], new Date("2026-12-09T17:00:00.000Z"));
    expect(await oneRow("id, unit, per_unit")).toMatchObject({ id: foods[0].id, unit: "whole",
      per_unit: { energy_kcal: 214 } });
    expect((await client.from("food_refs").select("id").eq("user_food_id", foods[0].id)).data).toHaveLength(1);
    const marks = (await allOps(h)).filter((op) => op.entity === "food_membership");
    expect(new Set(marks.map((op) => op.entity_id)).size).toBe(1);
  });
});

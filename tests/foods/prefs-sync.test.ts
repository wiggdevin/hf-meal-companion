import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, resetUser, runSql, userClient } from "../helpers/supabase";
import { seedUserFood } from "../log/fixtures";

if (!HAS_BRANCH) console.log("tests/foods/prefs-sync.test.ts: skipped — SUPABASE_TEST_* not set.");
const applyOp = async (
  client: SupabaseClient, userId: string, id: string, kind: "create" | "update",
  base_rev: number | null, status: "eats" | "avoid", note: string | null,
) => {
  const { data, error } = await client.rpc("apply_sync_op", {
    p_user_id: userId,
    p_op: { op_id: crypto.randomUUID(), entity: "user_food_prefs", entity_id: id, kind, base_rev,
      payload: { food_ref_id: id, status, role: "carb", no_cook: false, note }, client_ts: new Date().toISOString() },
  });
  if (error) throw error;
  return data as { status: string };
};

describe.skipIf(!HAS_BRANCH)("user_food_prefs from the phone", () => {
  it("lands avoid/eats ops keeping note and gives fresh profiles empty restrictions", async () => {
    const user = await ensureUser("a"); await resetUser(user.id);
    const client = await userClient(user); const admin = adminClient();
    const food = await seedUserFood(admin, user.id, { name: "Onion", per100g: { energy_kcal: 40 } });
    expect((await applyOp(client, user.id, food.foodRefId, "create", null, "avoid", "hurt on 9/12")).status).toBe("applied");
    const s = await client.from("user_food_prefs")
      .select("status, note, role, no_cook, rev").eq("food_ref_id", food.foodRefId).single();
    expect([s.error, s.data]).toEqual([null, expect.objectContaining({ status: "avoid", note: "hurt on 9/12", role: "carb" })]);
    expect((await applyOp(client, user.id, food.foodRefId, "update",
      s.data?.rev as number, "eats", "hurt on 9/12")).status).toBe("applied");
    expect((await client.from("user_food_prefs").select("status, note").eq("food_ref_id", food.foodRefId).single()).data)
      .toMatchObject({ status: "eats", note: "hurt on 9/12" });

    await resetUser(user.id);
    const cp = await admin.from("constraint_profiles")
      .insert({ user_id: user.id }).select("avoid_allergens, banned_categories").single();
    expect([cp.error, cp.data?.banned_categories ?? [], cp.data?.avoid_allergens ?? []]).toEqual([null, [], []]);
  });

  it.skipIf(!HAS_DB)("keeps policy_categories nullable with no default and returned by catalog_search", () => {
    expect(runSql(`
      create temp table policy_categories_probe (like catalog_food_revisions including defaults including constraints);
      insert into policy_categories_probe (description, catalog_food_id, catalog_version_id, quality_class, content_hash)
        values ('probe', 1, 1, 'analytical', 'probe');
      select coalesce(policy_categories::text, 'SQL NULL') from policy_categories_probe;`).trim().split("\n").at(-1))
      .toBe("SQL NULL");
    expect(runSql(`select is_nullable || ' ' || coalesce(column_default, 'no-default')
      from information_schema.columns where table_name='catalog_food_revisions' and column_name='policy_categories';`).trim())
      .toBe("YES no-default");
    expect(runSql("select pg_get_function_result('public.catalog_search'::regproc)")).toContain("policy_categories text[]");
  });

  it.skipIf(!HAS_BRANCH)("stores NULL for a provider draft without policyCategories", async () => {
    const user = await ensureUser("a"); const admin = adminClient(); const gtin = "00000000000017";
    const { error } = await admin.rpc("catalog_write_provider_revision", { p_user_id: user.id, p_source: "off",
      p_gtin14: gtin, p_draft: { description: "Window scan", per100g: { energy_kcal: 100 } } });
    expect(error).toBeNull();
    const row = await admin.from("catalog_barcodes").select("catalog_food_id").eq("gtin14", gtin).limit(1).single();
    const rev = await admin.from("catalog_food_revisions").select("policy_categories")
      .eq("catalog_food_id", row.data?.catalog_food_id).eq("is_active", true).single();
    expect([row.error, rev.error, rev.data?.policy_categories]).toEqual([null, null, null]);
  });
});

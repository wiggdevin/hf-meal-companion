import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HAS_BRANCH, adminClient, anonClient, ensureUser, resetUser, userClient, type TestUser } from "../helpers/supabase";

const USER_TABLES = [
  "user_foods", "user_food_prefs", "log_entries", "water_log", "plan_days", "user_settings", "gut_log",
  "recipes", "recipe_revisions", "recipe_items", "favorites_foods", "favorites_recipes", "favorites_meals",
  "favorites_meal_items", "target_profiles", "expenditure_estimates", "target_proposals", "constraint_profiles",
  "coach_threads", "coach_messages", "ai_calls", "api_tokens", "health_sources", "ingest_events",
  "health_samples", "change_seq", "change_log", "duplicate_groups", "log_items", "duplicate_group_members",
  "weigh_ins",
] as const;
/** Server-only tables no signed-in user may touch, their own rows included, each with a column to write and filter on. */
const SERVER_ONLY_TABLES = [
  ["billing_customers", "provider"], ["billing_checkouts", "price_ref"], ["billing_events", "event_type"],
  ["billing_subscriptions", "price_ref"], ["billing_entitlements", "feature"], ["billing_transactions", "provider"],
  ["billing_reconciliation", "currency"], ["support_cases", "category"], ["campaign_visits", "campaign_ref"],
  ["campaign_signups", "campaign_ref"], ["email_deliveries", "template"], ["email_suppressions", "reason"],
  ["support_replies", "template"], ["support_message_log", "action"],
  ["partner_referrals", "partner_ref"], ["billing_refund_requests", "charge_ref"],
  ["households", "id"], ["household_members", "user_id"], ["household_invitations", "secret_hash"],
  ["household_grants", "resource"], ["household_grant_log", "event"],
  ["shopping_list_people", "joined_at"], ["shopping_list_links", "secret_hash"],
] as const;
const must = <T>(res: { data: T; error: unknown }) => { expect(res.error).toBeNull(); return res.data; };
const forbidden = (res: { data: unknown; error: { message?: string } | null }) =>
  expect([res.data, res.error?.message?.includes("forbidden")]).toEqual([null, true]);

describe.skipIf(!HAS_BRANCH)("cross-user denial", () => {
  let a: TestUser;
  let bClient: SupabaseClient;
  let tokenId: string;
  const [foodId, refId, recipeId, revId, mealId, threadId] = [
    "11111111-1111-4111-8111-111111111111", "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    "88888888-8888-4888-8888-888888888888", "99999999-9999-4999-8999-999999999999",
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  ];

  beforeAll(async () => {
    a = await ensureUser("a");
    const b = await ensureUser("b");
    await Promise.all([resetUser(a.id), resetUser(b.id)]);
    const admin = adminClient();
    for (const op of [
      { entity: "user_foods", entity_id: foodId, payload: { name: "Chicken", kind: "custom" } },
      { entity: "water_log", entity_id: "2026-09-11", payload: { cups: 3 } },
      { entity: "plan_days", entity_id: "2026-09-11", payload: { floor_day: true } },
      { entity: "gut_log", entity_id: "22222222-2222-4222-8222-222222222222",
        payload: { local_date: "2026-09-11", tz: "America/New_York", state: "good" } },
      { entity: "user_settings", entity_id: "settings", payload: { first_opened_at: new Date().toISOString() } },
    ]) {
      expect((must(await admin.rpc("apply_sync_op", { p_user_id: a.id, p_op: { op_id: crypto.randomUUID(),
        kind: "create", base_rev: null, client_ts: new Date().toISOString(), ...op } })) as { status: string }).status)
        .toBe("applied");
    }
    const src = must(await admin.from("health_sources")
      .insert({ user_id: a.id, kind: "manual", device_label: "typed" }).select("id").single())!;
    must(await admin.from("health_samples").insert({ user_id: a.id, source_id: src.id, type: "body_mass", value: 140,
      unit: "lb", start_time: "2026-09-11T12:00:00Z", end_time: "2026-09-11T12:00:00Z", tz: "America/New_York" }));
    tokenId = must(await admin.from("api_tokens")
      .insert({ user_id: a.id, label: "codex", token_hash: Buffer.from("a".repeat(32)) }).select("id").single())!.id;
    for (const [table, row] of [
      ["food_refs", { id: refId, kind: "user", user_food_id: foodId }],
      ["recipes", { id: recipeId, name: "Bowl", user_id: a.id, servings: 1 }],
      ["recipe_revisions", { id: revId, recipe_id: recipeId, rev: 1 }],
      ["recipe_items", { recipe_revision_id: revId, seq: 1, qty: 1, unit: "cup", food_ref_id: refId, grams: 100 }],
      ["favorites_meals", { id: mealId, name: "Lunch", user_id: a.id }],
      ["favorites_meal_items", { meal_id: mealId, seq: 1, food_ref_id: refId, grams: 100 }],
      ["coach_threads", { id: threadId, user_id: a.id, title: "Check-in" }],
      ["coach_messages", { thread_id: threadId, user_id: a.id, role: "user", content: "hi", seq: 1 }],
    ] as const) must(await admin.from(table).insert(row));
    bClient = await userClient(b);
  });

  it.each(USER_TABLES)("user B reads zero rows from %s", async (table) => {
    expect(must(await bClient.from(table).select("*"))).toEqual([]);
  });

  it.each(SERVER_ONLY_TABLES)("nobody but the server reads or writes %s", async (table, column) => {
    expect((await adminClient().from(table).select("*").limit(1)).error).toBeNull();
    for (const client of [bClient, anonClient()]) {
      for (const r of [
        await client.from(table).select("*").limit(1), await client.from(table).insert({}),
        await client.from(table).update({ [column]: "touched" }).not(column, "is", null),
        await client.from(table).delete().not(column, "is", null),
      ]) expect(r.error?.code).toBe("42501");
    }
  });

  it("denies users the billing functions and access they grant themselves", async () => {
    const b = (await bClient.auth.getUser()).data.user!.id;
    const now = new Date().toISOString();
    for (const client of [bClient, anonClient()]) {
      for (const r of [
        await client.rpc("billing_claim_events", { p_limit: 1, p_lease_seconds: 60 }),
        await client.rpc("billing_ask_refund", { p_user: b, p_provider: "stripe", p_mode: "test", p_since: now }),
        await client.rpc("billing_first_payment", { p_user: b, p_provider: "stripe", p_mode: "test" }),
        await client.rpc("billing_open_refunds", { p_provider: "stripe", p_mode: "test" }),
        await client.rpc("membership_claim_notice", { p_mode: "test", p_lease_seconds: 60 }),
        await client.rpc("billing_apply_subscription", { p_expected_revision: 0, p_provider: "x", p_mode: "live", p_customer_ref: "x",
          p_subscription_ref: "x", p_price_ref: "x", p_tier: "individual", p_state: "active", p_paid_through: now,
          p_cancel_at_end: false, p_started_at: now, p_payment_failed_at: null, p_grace_until: null, p_ended_at: null,
          p_provider_updated_at: now, p_features: ["advanced_reports"], p_access_until: now }),
        await client.from("billing_entitlements").insert({ user_id: b, feature: "advanced_reports",
          source_ref: crypto.randomUUID(), mode: "live", source_kind: "grant", valid_from: now }),
      ]) expect(r.error?.code).toBe("42501");
    }
    expect(must(await adminClient().from("billing_entitlements").select("user_id").eq("user_id", b))).toEqual([]);
  });

  it("denies user B RPCs, token lookup, body profile access, and child inserts/updates", async () => {
    const admin = adminClient();
    const prefs = (await admin.from("user_food_prefs").select("food_ref_id, status").eq("user_id", a.id)).data;
    forbidden(await bClient.rpc("apply_sync_op", { p_user_id: a.id, p_op: { op_id: crypto.randomUUID(),
      entity: "water_log", entity_id: "2026-09-11", kind: "update", base_rev: 1, payload: { cups: 99 },
      client_ts: new Date().toISOString() } }));
    forbidden(await bClient.rpc("set_food_membership",
      { p_user: a.id, p_name_norm: "chicken", p_status: "avoid", p_note: null, p_rev: Date.now() }));
    forbidden(await bClient.rpc("sync_changes", { p_user_id: a.id, p_since: 0, p_limit: 500 }));
    forbidden(await bClient.rpc("get_or_create_food_ref",
      { p_user_id: a.id, p_kind: "user", p_catalog_food_id: null, p_user_food_id: foodId }));
    forbidden(await bClient.rpc("revoke_api_token", { p_user_id: a.id, p_token_id: tokenId }));
    expect((await bClient.rpc("lookup_api_token",
      { p_token_hash: `\\x${Buffer.from("a".repeat(32)).toString("hex")}` })).error).not.toBeNull();
    expect((await admin.from("water_log").select("cups").eq("user_id", a.id).eq("local_date", "2026-09-11").single()).data?.cups)
      .toBe(3);
    expect((await admin.from("user_food_prefs").select("food_ref_id, status").eq("user_id", a.id)).data).toEqual(prefs);
    expect((await admin.from("api_tokens").select("revoked_at").eq("id", tokenId).single()).data?.revoked_at).toBeNull();

    const body = { height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: 25 };
    expect(must(await admin.from("user_settings").update(body).eq("user_id", a.id).select("height_cm"))).toHaveLength(1);
    expect(must(await bClient.from("user_settings").select("height_cm, birth_year, sex, body_fat_pct").eq("user_id", a.id)))
      .toEqual([]);
    expect((await bClient.from("user_settings").update({ height_cm: 200, birth_year: 1900, sex: "male", body_fat_pct: 3 })
      .eq("user_id", a.id).select()).data ?? []).toEqual([]);
    expect((await admin.from("user_settings").select("height_cm, birth_year, sex, body_fat_pct").eq("user_id", a.id).single()).data)
      .toMatchObject(body);

    for (const r of await Promise.all([
      bClient.from("recipe_revisions").insert({ recipe_id: recipeId, rev: 2 }),
      bClient.from("recipe_items").insert({ recipe_revision_id: revId, seq: 2, qty: 1, unit: "cup", food_ref_id: refId, grams: 10 }),
      bClient.from("favorites_meal_items").insert({ meal_id: mealId, seq: 2, food_ref_id: refId, grams: 10 }),
      bClient.from("coach_messages").insert({ thread_id: threadId, user_id: a.id, role: "user", content: "hack", seq: 2 }),
    ])) expect(r.error).not.toBeNull();
    for (const r of await Promise.all([
      bClient.from("recipe_revisions").update({ rev: 99 }).eq("id", revId).select(),
      bClient.from("recipe_items").update({ grams: 999 }).eq("recipe_revision_id", revId).select(),
      bClient.from("favorites_meal_items").update({ grams: 999 }).eq("meal_id", mealId).select(),
      bClient.from("coach_messages").update({ content: "hacked" }).eq("thread_id", threadId).select(),
    ])) expect(r.data ?? []).toEqual([]);
    for (const [t, c, v, sel, want] of [
      ["recipe_revisions", "id", revId, "rev", { rev: 1 }],
      ["recipe_items", "recipe_revision_id", revId, "grams", { grams: 100 }],
      ["favorites_meal_items", "meal_id", mealId, "grams", { grams: 100 }],
      ["coach_messages", "thread_id", threadId, "content", { content: "hi" }],
    ] as const) {
      expect((await admin.from(t).select(sel).eq(c, v)).data).toEqual([want]);
    }
  });
});

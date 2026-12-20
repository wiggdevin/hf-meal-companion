import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { buildCoachContext } from "@/lib/server/coach-context";
import { serverStoreFor } from "@/lib/server/day-context";
import { mergeEntity, rebaseOp } from "@/lib/sync/merge";
import type { OpResult, SyncOp } from "@/lib/sync/types";
import { adminClient } from "../helpers/supabase";

const [url, anonKey, serviceKey] = [
  process.env.SUPABASE_TEST_URL ?? "", process.env.SUPABASE_TEST_ANON_KEY ?? "",
  process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? "",
];
const LOCAL = url.startsWith("http://127.0.0.1") && Boolean(anonKey && serviceKey);
const DATE = "2026-10-26";
const [aFirst, bFirst] = [
  { eaten_at: `${DATE}T12:00:00Z`, changed_at: `${DATE}T12:00:00Z` },
  { eaten_at: `${DATE}T18:00:00Z`, changed_at: `${DATE}T18:00:00Z` },
];
const comp = { name: "Catalog plate", qty: 100, unit: "g", role: "carb", macros: { kcal: 120, protein: 3, carbs: 26, fat: 1 } };
const itemOverrides = {
  "meal-1": { baseMealId: null, title: "First plate", components: [comp] },
  "meal-2": { baseMealId: null, title: "Second plate", components: [comp] },
};
type Slots = Record<string, { eaten_at: string | null; changed_at: string }>;
const planOp = (kind: "create" | "update", baseRev: number | null, eaten_slots: Slots, clientTs: string): SyncOp => ({
  op_id: crypto.randomUUID(), entity: "plan_days", entity_id: DATE, kind, base_rev: baseRev, client_ts: clientTs,
  payload: { floor_day: false, swaps: {}, slot_notes: {}, item_overrides: itemOverrides, eaten_slots },
});

describe.skipIf(!LOCAL)("new-user plan, food, target and coach isolation", () => {
  let admin: SupabaseClient;
  const ids: string[] = [];
  let a: { id: string; client: SupabaseClient };
  let b: { id: string; client: SupabaseClient };
  const ok = <T>(r: { data: T; error: unknown }) => { if (r.error) throw r.error; return r.data; };
  const apply = async (acct: typeof a, op: SyncOp) =>
    ok(await acct.client.rpc("apply_sync_op", { p_user_id: acct.id, p_op: op })) as OpResult;
  const lastPlan = async (acct: typeof a) => {
    const feed = await acct.client.rpc("sync_changes", { p_user_id: acct.id, p_since: 0, p_limit: 500 });
    expect(feed.error).toBeNull();
    return (feed.data as { entity: string; current: Record<string, unknown> }[])
      .filter((r) => r.entity === "plan_days").at(-1)?.current;
  };
  const account = async (label: string) => {
    const [password, email] = [`local-${crypto.randomUUID()}-A1!`,
      `newuser-t1-${label}-${Date.now()}-${crypto.randomUUID()}@example.test`];
    const user = ok(await admin.auth.admin.createUser({ email, password, email_confirm: true }) as never as { data: { user: { id: string } }; error: unknown }).user;
    ids.push(user.id);
    const client = createClient(url, anonKey, { auth: { persistSession: false } });
    ok(await client.auth.signInWithPassword({ email, password }) as never as { data: unknown; error: unknown });
    return { id: user.id, client };
  };
  const seed = async (acct: typeof a, label: string, initial: Slots) => {
    ok(await admin.from("user_settings").insert({ user_id: acct.id, first_opened_at: `${DATE}T00:00:00Z`,
      training_weekdays: [1], activity_level: "moderate", goal: "maintain", weight_kg: 70, height_cm: 170,
      birth_year: 1990, sex: "female" }));
    ok(await admin.rpc("write_target_revision", { p_user_id: acct.id, p_row: {
      effective_from: DATE, target_source: "derived", mode: "grams",
      training_macros: { kcal: label === "A" ? 2100 : 2200, protein: 130, carbs: 240, fat: 69 },
      rest_macros: { kcal: label === "A" ? 1800 : 1900, protein: 130, carbs: 165, fat: 69 },
      input_weight_kg: 70, input_weight_source: "onboarding", input_training_weekdays: [1],
      input_activity_level: "moderate", input_goal: "maintain", formula_name: "test-v1",
      kcal_min: 1650, protein_g_min: 120, fat_g_min: 50, carb_g_min: 100 } }));
    const food = ok(await admin.from("user_foods").insert({ user_id: acct.id, name: `T1 account ${label} food`,
      kind: "custom", per_100g: { energy_kcal: 120, protein: 3, carbohydrate: 26, fat_total: 1 } }).select("id").single())!;
    const ref = ok(await admin.from("food_refs").insert({ kind: "user", user_food_id: food.id }).select("id").single())!;
    ok(await admin.from("user_food_prefs").insert({ user_id: acct.id, food_ref_id: ref.id, status: "eats", role: "carb" }));
    expect(await apply(acct, planOp("create", null, initial, `${DATE}T12:01:00Z`))).toMatchObject({ status: "applied", rev: 1 });
  };

  beforeAll(async () => {
    admin = adminClient();
    [a, b] = await Promise.all([account("a"), account("b")]);
    await Promise.all([seed(a, "A", { coffee: aFirst }), seed(b, "B", { "meal-1": bFirst })]);
  });
  afterAll(async () => { for (const id of ids) await admin.auth.admin.deleteUser(id); });

  it("isolates RLS reads, blocks cross-account writes, and scopes privileged store/coach reads", async () => {
    const [aRows, bRows] = await Promise.all([
      a.client.from("plan_days").select("user_id,eaten_slots"), b.client.from("plan_days").select("user_id,eaten_slots"),
    ]);
    expect([aRows.error, bRows.error, aRows.data, bRows.data]).toEqual([
      null, null, [{ user_id: a.id, eaten_slots: { coffee: aFirst } }], [{ user_id: b.id, eaten_slots: { "meal-1": bFirst } }],
    ]);
    const denied = await a.client.from("plan_days").update({ floor_day: true })
      .eq("user_id", b.id).eq("local_date", DATE).select("user_id");
    expect([denied.error, denied.data]).toEqual([null, []]);
    expect((await admin.from("plan_days").select("floor_day").eq("user_id", b.id).eq("local_date", DATE).single()).data?.floor_day)
      .toBe(false);
    const [sA, sB, cA, cB] = await Promise.all([
      serverStoreFor(admin, a.id, DATE), serverStoreFor(admin, b.id, DATE),
      buildCoachContext(admin, a.client, a.id, { now: `${DATE}T13:00:00Z`, tz: "UTC", date: DATE }),
      buildCoachContext(admin, b.client, b.id, { now: `${DATE}T13:00:00Z`, tz: "UTC", date: DATE }),
    ]);
    expect([Object.values(sA.foods).map((f) => f.name), Object.values(sB.foods).map((f) => f.name),
      sA.days[DATE].eaten, sB.days[DATE].eaten, cA.lists.eats, cB.lists.eats, cA.day.targets?.kcal, cB.day.targets?.kcal])
      .toEqual([["T1 account A food"], ["T1 account B food"], { coffee: aFirst.eaten_at }, { "meal-1": bFirst.eaten_at },
        ["T1 account A food"], ["T1 account B food"], 2100, 2200]);
  });

  it("rebases simultaneous ticks per slot and keeps a newer untick tombstone", async () => {
    const [m1, m2] = [{ eaten_at: `${DATE}T13:00:00Z`, changed_at: `${DATE}T13:00:00Z` },
      { eaten_at: `${DATE}T14:00:00Z`, changed_at: `${DATE}T14:00:00Z` }];
    expect(await apply(a, planOp("update", 1, { coffee: aFirst, "meal-1": m1 }, `${DATE}T13:00:00Z`)))
      .toMatchObject({ status: "applied", rev: 2 });
    const stale = planOp("update", 1, { coffee: aFirst, "meal-2": m2 }, `${DATE}T14:00:00Z`);
    const conflict = await apply(a, stale);
    expect(conflict).toMatchObject({ status: "conflict", current_rev: 2 });
    if (conflict.status !== "conflict") throw new Error("expected plan conflict");
    const server = conflict.current as Record<string, unknown>;
    expect(await apply(a, rebaseOp(stale, mergeEntity("plan_days", stale.payload, server, stale.client_ts,
      String(server.updated_at)), conflict.current_rev))).toMatchObject({ status: "applied", rev: 3 });
    const unticked = { eaten_at: null, changed_at: `${DATE}T15:00:00Z` };
    expect(await apply(a, planOp("update", 3, { coffee: unticked, "meal-1": m1, "meal-2": m2 }, `${DATE}T15:00:00Z`)))
      .toMatchObject({ status: "applied", rev: 4 });
    const [aPlan, bPlan] = await Promise.all([lastPlan(a), lastPlan(b)]);
    expect([aPlan?.eaten_slots, bPlan?.eaten_slots]).toEqual([{ coffee: unticked, "meal-1": m1, "meal-2": m2 }, { "meal-1": bFirst }]);
    const [store, coach] = await Promise.all([serverStoreFor(admin, a.id, DATE),
      buildCoachContext(admin, a.client, a.id, { now: `${DATE}T16:00:00Z`, tz: "UTC", date: DATE })]);
    expect(store.days[DATE].eaten).toEqual({ "meal-1": m1.eaten_at, "meal-2": m2.eaten_at });
    expect([coach.day.slots.find((s) => s.slot === "coffee")?.state !== "eaten",
      coach.day.slots.find((s) => s.slot === "meal-1")?.state,
      coach.day.slots.find((s) => s.slot === "meal-2")?.state]).toEqual([true, "eaten", "eaten"]);
  });
});

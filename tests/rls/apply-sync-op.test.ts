import { beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HAS_BRANCH, adminClient, ensureUser, resetUser, userClient, type TestUser } from "../helpers/supabase";

type Kind = "create" | "update" | "delete" | "restore";
type Result = Record<string, unknown> & { status: string };
const [FOOD, GUT, ENTRY, GROUP, REF] = [
  "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444",
  "55555555-5555-4555-8555-555555555555", "66666666-6666-4666-8666-666666666666",
  "77777777-7777-4777-8777-777777777777",
];
const [DAY, TZ] = ["2026-09-11", "America/New_York"];
const CHICKEN = { name: "Chicken", kind: "custom" };
const GUT_GOOD = { local_date: DAY, tz: TZ, state: "good" };
const LOG_BASE = { eaten_at: `${DAY}T12:00:00Z`, tz: TZ, local_date: DAY, slot: "meal-1" };
const DUP = { local_date: DAY, slot: "meal-1", fingerprint: "deadbeef", state: "open" };

describe.skipIf(!HAS_BRANCH)("apply_sync_op", () => {
  let a: TestUser;
  let client: SupabaseClient;
  const op = async (entity: string, entityId: string, kind: Kind, baseRev: number | null,
    payload: Record<string, unknown> = {}, opId: string = crypto.randomUUID()): Promise<Result> => {
    const { data, error } = await client.rpc("apply_sync_op", { p_user_id: a.id,
      p_op: { op_id: opId, entity, entity_id: entityId, kind, base_rev: baseRev, payload, client_ts: new Date().toISOString() } });
    if (error) throw error;
    return data as Result;
  };
  const one = async (t: string, sel: string, col: string, val: string) =>
    (await adminClient().from(t).select(sel).eq(col, val).single()).data;
  const latest = async () =>
    (await adminClient().from("change_log").select("entity, entity_key, current")
      .eq("user_id", a.id).order("seq", { ascending: false }).limit(1).single()).data;
  const logCount = async () =>
    (await adminClient().from("change_log").select("*", { count: "exact", head: true }).eq("user_id", a.id)).count;

  beforeEach(async () => { a = await ensureUser("a"); await resetUser(a.id); client = await userClient(a); });

  it("handles create, duplicate op_id, stale update conflict, and duplicate create conflict", async () => {
    expect(await op("user_foods", FOOD, "create", null, CHICKEN)).toMatchObject({ status: "applied", rev: 1, seq: 1 });
    await op("user_foods", FOOD, "update", 1, { name: "Chicken thigh", kind: "custom" });
    const stale = await op("user_foods", FOOD, "update", 1, { name: "Nope", kind: "custom" });
    expect(stale).toMatchObject({ status: "conflict", entity: "user_foods", current_rev: 2 });
    expect((stale.current as { name: string }).name).toBe("Chicken thigh");
    expect(await one("user_foods", "name", "id", FOOD)).toMatchObject({ name: "Chicken thigh" });
    const opId = crypto.randomUUID();
    await op("water_log", DAY, "create", null, { cups: 2 }, opId);
    expect(await op("water_log", DAY, "update", 1, { cups: 9 }, opId)).toEqual({ op_id: opId, status: "duplicate" });
    expect((await adminClient().from("water_log").select("cups, rev").eq("user_id", a.id).eq("local_date", DAY).single()).data)
      .toMatchObject({ cups: 2, rev: 1 });
    await op("gut_log", GUT, "create", null, GUT_GOOD);
    expect(await op("gut_log", GUT, "create", null, { ...GUT_GOOD, state: "flare" }))
      .toMatchObject({ status: "conflict", current_rev: 1 });
  });

  it("handles gone, tombstone deleted, restore, idempotent restore, and unsupported ops", async () => {
    expect(await op("user_foods", FOOD, "update", 1, { name: "Ghost", kind: "custom" })).toMatchObject({ status: "gone" });
    await op("log_entries", ENTRY, "create", null, { ...LOG_BASE, method: "plan", items: [] });
    expect(await op("log_entries", ENTRY, "delete", 1)).toMatchObject({ status: "applied", rev: 2 });
    const stale = await op("log_entries", ENTRY, "update", 1, { ...LOG_BASE, slot: "meal-2", method: "plan", items: [] });
    expect([stale.status, Boolean(stale.deleted_at)]).toEqual(["deleted", true]);
    const entry = await one("log_entries", "slot, deleted_at", "id", ENTRY) as unknown as { slot: string; deleted_at: string | null };
    expect([entry.slot, entry.deleted_at !== null]).toEqual(["meal-1", true]);
    await op("gut_log", GUT, "create", null, GUT_GOOD);
    const before = await logCount();
    expect([await op("gut_log", GUT, "restore", 1), await logCount()])
      .toEqual([expect.objectContaining({ status: "applied", rev: 1 }), before]);
    await op("gut_log", GUT, "delete", 1);
    expect(await op("gut_log", GUT, "restore", 2)).toMatchObject({ status: "applied", rev: 3 });
    expect(await one("gut_log", "deleted_at", "id", GUT)).toMatchObject({ deleted_at: null });
    await op("water_log", DAY, "create", null, { cups: 2 });
    const del = await op("water_log", DAY, "delete", 1);
    expect(del).toEqual({ op_id: del.op_id, status: "unsupported" });
    expect((await adminClient().from("water_log").select("cups, rev").eq("user_id", a.id).eq("local_date", DAY).single()).data)
      .toMatchObject({ cups: 2, rev: 1 });
    await op("plan_days", DAY, "create", null, { floor_day: false });
    expect((await op("plan_days", DAY, "restore", 1)).status).toBe("unsupported");
  });

  it("emits contiguous seq, pages sync_changes, replaces log_items, and keys user_food_prefs", async () => {
    await op("user_foods", FOOD, "create", null, CHICKEN);
    await op("water_log", DAY, "create", null, { cups: 1 });
    await op("plan_days", DAY, "create", null, { floor_day: true });
    await op("water_log", DAY, "update", 1, { cups: 2 });
    const all = await client.rpc("sync_changes", { p_user_id: a.id, p_since: 0, p_limit: 500 });
    expect([all.error, (all.data as { seq: number }[]).map((r) => r.seq)]).toEqual([null, [1, 2, 3, 4]]);
    const paged = await client.rpc("sync_changes", { p_user_id: a.id, p_since: 1, p_limit: 500 });
    expect((paged.data as { seq: number }[]).map((r) => r.seq)).toEqual([2, 3, 4]);
    const admin = adminClient();
    expect((await admin.from("food_refs").insert({ id: REF, kind: "user", user_food_id: FOOD })).error).toBeNull();
    await op("log_entries", ENTRY, "create", null, { ...LOG_BASE, method: "text", items: [
      { seq: 1, qty: 1, unit: "cup", food_ref_id: REF, grams: 150, snapshot: {} },
      { seq: 2, qty: 2, unit: "cup", food_ref_id: REF, grams: 300, snapshot: {} },
    ] });
    await op("log_entries", ENTRY, "update", 1, { ...LOG_BASE, method: "text", items: [
      { seq: 1, qty: 3, unit: "cup", food_ref_id: REF, grams: 450, snapshot: {} },
    ] });
    const items = ((await latest())?.current as { items: { grams: number }[] }).items;
    expect([items.length, items[0].grams]).toEqual([1, 450]);
    expect((await op("user_food_prefs", REF, "create", null, { status: "eats", role: "carb" })).status).toBe("applied");
    expect((await admin.from("user_food_prefs").select("status").eq("user_id", a.id).eq("food_ref_id", REF).single()).data?.status)
      .toBe("eats");
  });

  it.each([
    ["user_foods", FOOD, { name: "X", kind: "custom" }],
    ["log_entries", ENTRY, { ...LOG_BASE, method: "plan", items: [] }], ["gut_log", GUT, GUT_GOOD],
    ["duplicate_groups", GROUP, DUP], ["water_log", DAY, { cups: 1 }],
    ["plan_days", DAY, { floor_day: false }], ["user_settings", "settings", { first_opened_at: `${DAY}T12:00:00Z` }],
  ] as const)("entity_key %s round-trips into change_log", async (entity, key, payload) => {
    expect((await op(entity, key, "create", null, payload as Record<string, unknown>)).status).toBe("applied");
    expect(await latest()).toMatchObject({ entity, entity_key: key });
  });

  it("converges duplicate_groups with same fingerprint and rejects malformed entity_key", async () => {
    expect((await op("duplicate_groups", GROUP, "create", null, DUP)).status).toBe("applied");
    expect((await op("duplicate_groups", "77777777-7777-4777-8888-777777777777", "create", null, DUP)).status)
      .toBe("applied");
    expect((await adminClient().from("duplicate_groups").select("id").eq("user_id", a.id).eq("slot", "meal-1")).data)
      .toHaveLength(1);
    const bad = await client.rpc("apply_sync_op", { p_user_id: a.id, p_op: { op_id: crypto.randomUUID(),
      entity: "water_log", entity_id: "11 September", kind: "create", base_rev: null, payload: {},
      client_ts: new Date().toISOString() } });
    expect(bad.error?.message).toContain("bad_entity_key");
  });
});

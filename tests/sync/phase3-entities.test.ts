import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HAS_BRANCH, adminClient, ensureUser, resetUser, userClient } from "../helpers/supabase";
import { seedCatalogFood, seedUserFood, type Fixture } from "../log/fixtures";
import { applySyncOp, rpcOp, syncChanges } from "./_db";

const RECIPE = "88888888-8888-4888-8888-888888888888";
const riceItems = (rice: Fixture, grams: number) => [{ seq: 1, food_ref_id: rice.foodRefId, qty: 1, unit: "g", grams, state: "cooked" }];
const ricePer100 = { energy_kcal: 130, protein: 2.7, carbohydrate: 28, fat_total: 0.3, fiber_total: 0.4 };
const freshA = async () => {
  const user = await ensureUser("a"); await resetUser(user.id);
  return { user, client: await userClient(user), admin: adminClient() };
};
const seedRice = (admin: SupabaseClient, userId: string) =>
  seedCatalogFood(admin, userId, { sourceId: "p3-rice", description: "Rice, white, cooked", per100g: ricePer100 });
const recipeRefId = async (admin: SupabaseClient, id: string) => {
  const { data, error } = await admin.from("food_refs").select("id").eq("user_food_id", id).single();
  if (error) throw error; return data.id as string;
};
const recipeWrite = (
  c: SupabaseClient, uid: string, kind: "create" | "update", rev: number | null,
  name: string, servings: number, items: Record<string, unknown>[],
) => rpcOp(c, uid, "recipes", RECIPE, kind, rev, { id: RECIPE, name, servings, items });
async function seedRecipe() {
  const ctx = await freshA(); const rice = await seedRice(ctx.admin, ctx.user.id);
  const created = await recipeWrite(ctx.client, ctx.user.id, "create", null, "Rice tray", 4, riceItems(rice, 400));
  if (created.status !== "applied") throw new Error(`seedRecipe: recipe create ${created.status}`);
  const foodRefId = await recipeRefId(ctx.admin, RECIPE);
  const logged = await rpcOp(ctx.client, ctx.user.id, "log_entries", crypto.randomUUID(), "create", null, {
    eaten_at: "2026-09-19T12:00:00-07:00", tz: "America/Los_Angeles", local_date: "2026-09-19",
    slot: "meal1", method: "search", items: [{ seq: 1, qty: 1, unit: "g", food_ref_id: foodRefId, grams: 100 }],
  });
  if (logged.status !== "applied") throw new Error(`seedRecipe: log entry create ${logged.status}`);
  return { ...ctx, rice };
}

describe.skipIf(!HAS_BRANCH)("phase 3 sync bookkeeping columns", () => {
  beforeAll(() => { /* migrations applied by pnpm db:push before running */ });
  it.each([
    ["favorites_foods", "rev, created_at, updated_at, deleted_at"], ["favorites_recipes", "rev, created_at, updated_at, deleted_at"],
    ["favorites_meals", "rev, created_at, updated_at, deleted_at"], ["recipes", "updated_at"],
  ])("exposes bookkeeping columns on %s", async (t, cols) => {
    expect((await adminClient().from(t).select(cols).limit(1)).error).toBeNull();
  });
  it("enforces water_goal_cups default/bounds and rejects non-uuid entity keys", async () => {
    const { user, client, admin } = await freshA();
    expect((await admin.from("user_settings").insert({ user_id: user.id, first_opened_at: new Date().toISOString() })
      .select("water_goal_cups").single()).data?.water_goal_cups).toBe(8);
    for (const v of [0, 31]) {
      expect((await admin.from("user_settings").update({ water_goal_cups: v }).eq("user_id", user.id)).error).not.toBeNull();
    }
    const { data, error } = await applySyncOp(client, user.id, { op_id: crypto.randomUUID(), entity: "recipes",
      entity_id: "2026-09-19", kind: "create", base_rev: null, payload: {}, client_ts: new Date().toISOString() });
    expect([data, error?.message]).toEqual([null, expect.stringContaining("bad_entity_key")]);
  });
  it("writes recipe, revision, items, user_foods twin, and propagates twin through sync_changes", async () => {
    const { user, client, admin, rice } = await seedRecipe();
    const cur = await admin.rpc("_sync_current", { p_user_id: user.id, p_entity: "recipes", p_key: RECIPE });
    expect(cur.data).toMatchObject({
      revision_rev: 1, nutrients_per_serving: { energy_kcal: 130, coverage: 1 }, food_ref_id: expect.any(String),
    });
    expect((await admin.from("user_foods").select("kind, per_100g").eq("id", RECIPE).single()).data)
      .toMatchObject({ kind: "recipe", per_100g: { energy_kcal: 130 } });
    const resolved = await admin.rpc("get_or_create_food_ref",
      { p_user_id: user.id, p_kind: "user", p_catalog_food_id: null, p_user_food_id: RECIPE });
    expect([resolved.error, resolved.data]).toEqual([null, await recipeRefId(admin, RECIPE)]);
    const twin = async () => (await syncChanges(admin, user.id, 0)).filter((c) => c.entity === "user_foods" && c.entity_key === RECIPE);
    expect(await twin()).toMatchObject([{ rev: 1, op: "create", current: { kind: "recipe" } }]);
    await recipeWrite(client, user.id, "update", 1, "Rice tray v2", 4, riceItems(rice, 800));
    expect((await twin())[1]).toMatchObject({ rev: 2, op: "update" });
    await rpcOp(client, user.id, "recipes", RECIPE, "delete", 2, {});
    expect(await twin()).toMatchObject([{ rev: 1 }, { rev: 2 }, { rev: 3, op: "delete", current: null }]);
  });
  it("conflicts on stale base_rev, preserves rev 1 & log snapshot, and reports partial coverage", async () => {
    const { user, client, admin, rice } = await seedRecipe();
    const rev1 = () => admin.from("recipe_revisions").select("id, rev, nutrients_per_serving")
      .eq("recipe_id", RECIPE).eq("rev", 1).single();
    const refId = await recipeRefId(admin, RECIPE);
    const [before, logged] = [await rev1(),
      await admin.from("log_items").select("id, snapshot").eq("food_ref_id", refId).single()];
    await recipeWrite(client, user.id, "update", 1, "Rice tray v2", 8, riceItems(rice, 400));
    expect((await rev1()).data).toEqual(before.data);
    expect((await admin.from("log_items").select("id, snapshot").eq("id", logged.data!.id).single()).data).toEqual(logged.data);
    expect(await recipeWrite(client, user.id, "update", 1, "Nope", 4, riceItems(rice, 400)))
      .toMatchObject({ status: "conflict", entity: "recipes", current_rev: 2 });
    const revs = await admin.from("recipe_revisions").select("rev").eq("recipe_id", RECIPE).order("rev");
    expect(revs.data?.map((r) => r.rev)).toEqual([1, 2]);
    const oil = await seedUserFood(admin, user.id, {
      name: "Olive oil", per100g: { energy_kcal: 884, protein: 0, carbohydrate: 0, fat_total: 100, fiber_total: null },
    });
    await recipeWrite(client, user.id, "update", 2, "Rice tray", 4, [
      ...riceItems(rice, 400), { seq: 2, food_ref_id: oil.foodRefId, qty: 1, unit: "g", grams: 10, state: "raw" },
    ]);
    const n = (await admin.from("recipe_revisions").select("nutrients_per_serving")
      .eq("recipe_id", RECIPE).eq("rev", 3).single()).data!.nutrients_per_serving;
    expect(Number(n.coverage)).toBeLessThan(1); expect(Number(n.coverage)).toBeGreaterThan(0); expect(Number(n.fiber_total)).toBe(0.4);
  });
  it("supports water corrections, concurrent favorites, and favorite tombstones", async () => {
    const { user, client, admin } = await freshA();
    await rpcOp(client, user.id, "water_log", "2026-09-19", "create", null, { cups: 5 });
    await rpcOp(client, user.id, "water_log", "2026-09-19", "update", 1, { cups: 3 });
    const w = await admin.from("water_log").select("cups").eq("user_id", user.id).eq("local_date", "2026-09-19").single();
    expect(w.data?.cups).toBe(3);
    const [a, b] = await Promise.all(["fav-a", "fav-b"].map((s) =>
      seedCatalogFood(admin, user.id, { sourceId: s, description: s, per100g: { energy_kcal: 100 } })));
    await rpcOp(client, user.id, "favorites_foods", a.foodRefId, "create", null, { food_ref_id: a.foodRefId, sort: 1 });
    await rpcOp(client, user.id, "favorites_foods", b.foodRefId, "create", null, { food_ref_id: b.foodRefId, sort: 2 });
    expect((await admin.from("favorites_foods").select("food_ref_id").eq("user_id", user.id).is("deleted_at", null)).data?.length).toBe(2);
    expect(await rpcOp(client, user.id, "favorites_foods", a.foodRefId, "delete", 1, {})).toMatchObject({ status: "applied", rev: 2 });
    expect(await rpcOp(client, user.id, "favorites_foods", a.foodRefId, "update", 1,
      { food_ref_id: a.foodRefId, sort: 9 })).toMatchObject({ status: "deleted" });
  });
});

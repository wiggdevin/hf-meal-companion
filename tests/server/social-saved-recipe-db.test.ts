import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { persistVerifiedRecipeDraft } from "@/lib/server/social-store";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";
import { rpcOp, syncChanges } from "../sync/_db";

type Member = { client: SupabaseClient; userId: string };

describe.skipIf(!HAS_BRANCH)("a recipe saved from a community post (real sync writer)", () => {
  let a: Member, b: Member, admin: SupabaseClient, foodRefId: string;
  const recipeId = randomUUID();

  const save = (client: SupabaseClient, servings = 1) => persistVerifiedRecipeDraft(admin, {
    client, userId: a.userId, recipeId, name: "Rice bowl", totalGrams: 200, servings, checkItemsMatch: false,
    items: [{ seq: 0, foodRefId, grams: 200, catalogRevisionId: null }],
    displayNutrition: { kcal: 260, proteinG: 5.4, carbsG: 56, fatG: 0.6 },
  });
  const recipeChanges = async (who: Member) => (await syncChanges(who.client, who.userId, 0)).filter((c) => c.entity === "recipes");

  beforeAll(async () => { ({ a, b, admin } = await createTestUsers()); });
  beforeEach(async () => {
    await resetUser(a.userId);
    await resetUser(b.userId);
    const foodId = randomUUID();
    await rpcOp(a.client, a.userId, "user_foods", foodId, "create", null, {
      name: "Rice, cooked", kind: "custom", per_100g: { energy_kcal: 130, protein: 2.7, carbohydrate: 28, fat_total: 0.3 },
    });
    const { data, error } = await a.client.rpc("get_or_create_food_ref", {
      p_user_id: a.userId, p_kind: "user", p_catalog_food_id: null, p_user_food_id: foodId,
    });
    if (error) throw error;
    foodRefId = data as string;
  });
  afterAll(async () => { if (admin) { await resetUser(a.userId); await resetUser(b.userId); } });

  it("reaches the owner's phone once, with its ingredients and nutrition, and nobody else's", async () => {
    expect(await save(a.client)).toMatchObject({ outcome: "created", recipeId, name: "Rice bowl", ingredientCount: 1 });
    expect(await save(a.client)).toMatchObject({ outcome: "existing", recipeId });

    const changes = await recipeChanges(a);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      op: "create", entity_key: recipeId,
      current: {
        name: "Rice bowl", rev: 1, deleted_at: null, items: [{ food_ref_id: foodRefId, grams: 200, unit: "g" }],
        nutrients_per_serving: { energy_kcal: 260, protein: 5.4, carbohydrate: 56, fat_total: 0.6 },
      },
    });
    expect(await recipeChanges(b)).toEqual([]);
  });

  it("writes the nutrition of one serving when the recipe is for more", async () => {
    expect(await save(a.client, 2)).toMatchObject({ outcome: "created" });
    expect((await recipeChanges(a))[0]).toMatchObject({ current: { servings: 2, nutrients_per_serving: { energy_kcal: 130, protein: 2.7, carbohydrate: 28, fat_total: 0.3 } } });
  });

  it("brings a recipe to the phone that was saved before without a change-log row", async () => {
    const revisionId = randomUUID();
    for (const [table, row] of [
      ["recipes", { id: recipeId, user_id: a.userId, name: "Rice bowl", rev: 1, servings: 1, yield_grams: 200 }],
      ["recipe_revisions", { id: revisionId, recipe_id: recipeId, rev: 1, nutrients_per_serving: { energy_kcal: 260 } }],
      ["recipe_items", { recipe_revision_id: revisionId, seq: 0, qty: 200, unit: "g", grams: 200, food_ref_id: foodRefId, state: "raw" }],
    ] as const) expect((await admin.from(table).insert(row)).error, table).toBeNull();
    expect(await recipeChanges(a)).toEqual([]);

    expect(await save(a.client)).toMatchObject({ outcome: "existing", recipeId });
    expect(await save(a.client)).toMatchObject({ outcome: "existing", recipeId });
    const changes = await recipeChanges(a);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ entity_key: recipeId, current: { name: "Rice bowl", rev: 2, items: [{ food_ref_id: foodRefId, grams: 200 }] } });
  });

  it("never replaces a recipe that the owner edited, even without its change-log rows", async () => {
    await save(a.client);
    await rpcOp(a.client, a.userId, "recipes", recipeId, "update", 1, {
      id: recipeId, name: "My bowl", servings: 1, yield_grams: 90,
      items: [{ seq: 0, food_ref_id: foodRefId, qty: 90, unit: "g", grams: 90, state: "raw" }],
    });
    expect((await admin.from("change_log").delete().eq("user_id", a.userId).eq("entity", "recipes")).error).toBeNull();
    expect(await save(a.client)).toMatchObject({ outcome: "existing", name: "My bowl", rev: 2 });
    expect((await admin.from("recipes").select("name,rev").eq("id", recipeId).single()).data).toEqual({ name: "My bowl", rev: 2 });
  });

  it.each(["update", "delete"] as const)("keeps an owner's %s that lands between the check and the write", async (kind) => {
    await save(a.client);
    expect((await admin.from("change_log").delete().eq("user_id", a.userId).eq("entity", "recipes")).error).toBeNull();
    const racing = { rpc: async (fn: string, args: Record<string, unknown>) => {
      await rpcOp(a.client, a.userId, "recipes", recipeId, kind, 1, kind === "delete" ? {} : {
        id: recipeId, name: "My bowl", servings: 1, yield_grams: 90,
        items: [{ seq: 0, food_ref_id: foodRefId, qty: 90, unit: "g", grams: 90, state: "raw" }],
      });
      return a.client.rpc(fn, args);
    } } as unknown as SupabaseClient;
    expect(await save(racing)).toMatchObject(kind === "delete"
      ? { outcome: "conflict", reason: "deleted" } : { outcome: "existing", name: "My bowl", rev: 2 });
  });

  it("writes nothing for another account", async () => {
    expect(await save(b.client)).toMatchObject({ outcome: "unavailable" });
    expect((await admin.from("recipes").select("id").eq("id", recipeId)).data).toEqual([]);
  });

  it("stays removed after the owner removes it", async () => {
    await save(a.client);
    await rpcOp(a.client, a.userId, "recipes", recipeId, "delete", 1);
    expect(await save(a.client)).toEqual({ outcome: "conflict", reason: "deleted" });
  });
});

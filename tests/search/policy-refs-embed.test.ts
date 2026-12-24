import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, ensureUser, HAS_BRANCH, userClient } from "../helpers/supabase";
import { dropCatalogFoods, seedCatalogFood } from "../log/fixtures";
import { refsOfEmbed, searchFoods } from "@/lib/server/catalog";

if (!HAS_BRANCH) {
  console.warn("[needs branch] tests/search/policy-refs-embed.test.ts: live embed shape and search portions "
    + "are NOT pinned in this run — set SUPABASE_TEST_URL to check them.");
}
describe("refsOfEmbed", () => {
  it("reads an array embed, an object embed and an absent one alike", () => {
    expect([refsOfEmbed([{ id: "a" }, { id: "b" }]), refsOfEmbed({ id: "a" }),
      refsOfEmbed(null), refsOfEmbed(undefined)]).toEqual([["a", "b"], ["a"], [], []]);
  });
});
describe.skipIf(!HAS_BRANCH)("live branch catalog reads [needs branch]", () => {
  const [userFoodId, refId] = ["aaaaaaaa-0000-4000-8000-0000000009e1", "bbbbbbbb-0000-4000-8000-0000000009e1"];
  let [admin, client] = [null as unknown as SupabaseClient, null as unknown as SupabaseClient];
  let [catalogFoodId, userId] = [0, ""];
  const cleanup = async () => {
    await admin.from("food_refs").delete().eq("id", refId);
    await admin.from("user_foods").delete().eq("id", userFoodId);
    await Promise.all([dropCatalogFoods(admin, "t9-embed-"), dropCatalogFoods(admin, "portions-db-1")]);
  };
  beforeAll(async () => {
    admin = adminClient();
    const user = await ensureUser("a");
    client = await userClient(user);
    userId = user.id;
    await cleanup();
    catalogFoodId = (await seedCatalogFood(admin, user.id, {
      sourceId: "t9-embed-1", description: "Embed probe food", per100g: { energy_kcal: 100, protein: 1 },
    })).foodId;
    const food = await admin.from("user_foods").insert({ id: userFoodId, user_id: user.id,
      name: "T9 embed probe", kind: "custom", catalog_food_id: catalogFoodId, per_100g: {} });
    if (food.error) throw food.error;
    const ref = await admin.from("food_refs").insert({ id: refId, kind: "user", user_food_id: userFoodId });
    if (ref.error) throw ref.error;
    await seedCatalogFood(admin, user.id, {
      sourceId: "portions-db-1", description: "Zzqportions probe chicken breast",
      per100g: { energy_kcal: 165, protein: 31, carbohydrate: 0, fat_total: 3.6 },
      portions: [{ description: "3 oz", gram_weight: 85, is_default: true, seq: 1 },
        { description: "1 breast", gram_weight: 172, is_default: false, seq: 2 }],
    });
  });
  afterAll(cleanup);
  it("returns user_foods -> food_refs as an array and carries real portions/kcal in search", async () => {
    const { data, error } = await admin.from("user_foods")
      .select("catalog_food_id, food_refs ( id )").eq("catalog_food_id", catalogFoodId);
    expect(error).toBeNull();
    const rows = (data ?? []) as { catalog_food_id: number; food_refs: unknown }[];
    expect([rows.length, Array.isArray(rows[0].food_refs), refsOfEmbed(rows[0].food_refs)]).toEqual([1, true, [refId]]);
    const hit = (await searchFoods(client, { q: "Zzqportions probe chicken" }, userId))
      .hits.find((h) => h.description === "Zzqportions probe chicken breast");
    expect(hit).toBeDefined();
    expect([hit!.kcalPer100g, hit!.per100g, hit!.defaultPortion]).toEqual([
      165, { kcal: 165, protein: 31, carbs: 0, fat: 3.6 }, { id: expect.any(String), label: "3 oz", grams: 85, kcal: 140 },
    ]);
    expect(hit!.portions).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "1 breast", grams: 172, kcal: 284 }),
      { id: null, label: "100 g", grams: 100, kcal: 165 },
    ]));
  });
});

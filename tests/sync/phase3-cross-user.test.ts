import { describe, expect, it } from "vitest";
import { HAS_BRANCH, createTestUsers } from "../helpers/supabase";
import { uuid } from "../log/fixtures";
import { applySyncOp } from "./_db";

const RECIPE = uuid(32);
const OWNED = ["recipes", "recipe_revisions", "recipe_items", "favorites_foods",
  "favorites_recipes", "favorites_meals", "favorites_meal_items", "user_settings"];

describe.skipIf(!HAS_BRANCH)("phase 3 cross-user denial", () => {
  it("hides user a's rows from user b and refuses cross-user updates and apply_sync_op", async () => {
    const { a, b, admin } = await createTestUsers();
    await admin.from("recipes").upsert({ id: RECIPE, user_id: a.userId, name: "Hers", servings: 4 });
    for (const table of OWNED) {
      const { data, error } = await b.client.from(table).select("*");
      expect([table, error, data?.length ?? 0]).toEqual([table, null, 0]); // RLS filters without erroring
    }
    const { error: updErr } = await b.client.from("recipes").update({ name: "Mine now" }).eq("user_id", a.userId);
    expect([updErr === null, (await b.client.from("recipes").select("id").eq("user_id", a.userId)).data?.length ?? 0]).toEqual([true, 0]);
    const { error: rpcErr } = await applySyncOp(b.client, a.userId, { op_id: crypto.randomUUID(), entity: "recipes",
      entity_id: RECIPE, kind: "update", base_rev: 1, payload: {}, client_ts: new Date().toISOString() });
    expect(rpcErr?.message).toContain("forbidden");
  });
});

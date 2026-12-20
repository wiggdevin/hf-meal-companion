import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, must, mustInsert, resetRateLimits, seedTarget } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { POST } from "@/app/api/plan/ideas/route";
import { planIdeas } from "@/lib/server/plan-ideas";
const CANARY = `Canary salmon ${crypto.randomUUID().slice(0, 8)}`, DATE = "2099-05-04";
const cardNames = (cards: { items: { name: string }[] }[]) => cards.flatMap((x) => x.items.map((i) => i.name));
describe.skipIf(!LOCAL_READY)("plan ideas isolation (canary)", () => {
  const c = localPair("ideas", routeAdmin, async ({ admin, a, b }) => {
    for (const userId of [a.id, b.id]) {
      await must(admin.from("user_settings").upsert({ user_id: userId, first_opened_at: new Date().toISOString() }));
      await seedTarget(userId, DATE, 2000, { protein: 120, rev: 1 }, admin);
    }
    const food = await mustInsert<{ id: string }>("user_foods", { user_id: b.id, name: CANARY, kind: "custom",
      per_100g: { protein: 25, carbohydrate: 0, fat_total: 12, energy_kcal: 208 } }, admin);
    const ref = await must(admin.rpc("get_or_create_food_ref",
      { p_user_id: b.id, p_kind: "user", p_catalog_food_id: null, p_user_food_id: food.id }));
    await mustInsert("user_food_prefs", { user_id: b.id, food_ref_id: ref.data, status: "eats", role: "protein" }, admin);
  });
  const rowsOf = async (id: string) => {
    const [foods, prefs] = await Promise.all([
      c.admin.from("user_foods").select("id,name,rev,deleted_at").eq("user_id", id).order("id"),
      c.admin.from("user_food_prefs").select("food_ref_id,status").eq("user_id", id).order("food_ref_id"),
    ]);
    return { foods: foods.data, prefs: prefs.data };
  };
  it("the route builds A's ideas from A's foods only, even with B's id claimed", async () => {
    const before = await rowsOf(c.b.id); resetRateLimits();
    const res = await POST(authReq(c.a, "/api/plan/ideas",
      { body: { chip: "choose", slot: "meal-2", date: DATE, zone: "UTC" }, claimedId: c.b.id }));
    if (res.status === 200) expect(cardNames((await res.json()).cards)).not.toContain(CANARY);
    else expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await rowsOf(c.b.id)).toEqual(before);
  });
  it("the builder, called as A, never reads B's Favored canary", async () => {
    const before = await rowsOf(c.b.id);
    const answer = await planIdeas(c.a.client, c.admin, c.a.id,
      { chip: "on_hand", slot: "meal-2", date: DATE, zone: "UTC", stated: [CANARY] });
    expect(cardNames(answer.cards)).not.toContain(CANARY); expect(await rowsOf(c.b.id)).toEqual(before);
  });
});

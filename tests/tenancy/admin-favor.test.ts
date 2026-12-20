import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, must, mustInsert, resetRateLimits, type LocalAccount } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { POST } from "@/app/api/foods/favor/route";
import { GET as tasteGET } from "@/app/api/foods/taste/route";
import { foodKey, inputHash } from "@/lib/foods/facet-keys";
import { facetRubricVersion } from "@/lib/foods/facet-vocabulary";
import { applyLogEntry } from "@/lib/server/log";
import { readMembershipRevisions } from "@/lib/server/membership-revisions";
const CANARY = "favor canary stew", KIWI = "favor canary kiwi", TODAY = new Date().toISOString().slice(0, 10);
const favorReq = (acct: LocalAccount, key: string, claimedId?: string) =>
  authReq(acct, "/api/foods/favor", { body: { key }, claimedId });
describe.skipIf(!LOCAL_READY)("favor isolation (canary)", () => {
  const c = localPair("favor", routeAdmin, async ({ admin, a, b }) => {
    for (const [acct, status, rev] of [[b, "eats", 100], [b, "avoid", 7], [a, "eats", 3]] as const) {
      const p_name_norm = acct === a ? "favor a own" : status === "avoid" ? `${CANARY} avoid` : CANARY;
      await must(acct.client.rpc("set_food_membership", { p_user: acct.id, p_name_norm, p_status: status, p_note: null, p_rev: rev }));
    }
    const food = await mustInsert<{ id: string }>("user_foods", { user_id: a.id, name: "Favor canary kiwi", kind: "custom",
      per_100g: { protein: 1, carbohydrate: 15, fat_total: 0.5 } }, admin);
    await mustInsert("food_facets", { facet: "human_food", rubric_version: facetRubricVersion("human_food"), p: 0.99,
      model: "canary", food_key: foodKey({ kind: "user_food", id: food.id, rev: 1 }),
      input_hash: inputHash({ name: "Favor canary kiwi", brand: null, ingredientsText: null }) }, admin);
    const ref = await must(a.client.rpc("get_or_create_food_ref",
      { p_user_id: a.id, p_kind: "user", p_catalog_food_id: null, p_user_food_id: food.id }));
    const logged = await applyLogEntry(a.client, a.id, { entry_id: crypto.randomUUID(), eaten_at: `${TODAY}T12:00:00.000Z`,
      tz: "UTC", local_date: TODAY, slot: "meal-1", method: "search",
      items: [{ id: crypto.randomUUID(), seq: 1, food_ref_id: ref.data, qty: 1, unit: "g", grams: 120 }] });
    if ("status" in logged && logged.status !== "ok") throw new Error(`log seed: ${logged.status}`);
  });
  const marksOf = async (id: string) =>
    (await must(c.admin.from("food_membership_revisions").select("name_norm,status,rev").eq("user_id", id).order("name_norm"))).data;
  const kiwiItem = async () => {
    resetRateLimits(); const res = await tasteGET(authReq(c.a, `/api/foods/taste?date=${TODAY}`)); expect(res.status).toBe(200);
    return ((await res.json()) as { items: { key: string; favorable: boolean }[] }).items.find((i) => i.key === `f:${KIWI}`);
  };
  it("the owner-filtered read returns A's marks only; A's session client sees none of B's", async () => {
    const mine = await readMembershipRevisions(c.a.id, ["favor a own", CANARY, `${CANARY} avoid`]);
    expect([...mine.keys()]).toEqual(["favor a own"]);
    expect(mine.get("favor a own")).toMatchObject({ status: "eats", rev: 3 });
    const direct = await c.a.client.from("food_membership_revisions").select("name_norm,user_id");
    expect((direct.data ?? []).every((r) => r.user_id === c.a.id)).toBe(true);
    expect((direct.data ?? []).map((r) => r.name_norm)).not.toContain(CANARY);
  });
  it("A cannot favor B's food by a crafted key, even with B's id claimed; B's marks are unchanged", async () => {
    const before = await marksOf(c.b.id), res = await POST(favorReq(c.a, `f:${CANARY}`));
    expect(res.status).toBe(404);
    expect((await POST(favorReq(c.a, `f:${CANARY}`, c.b.id))).status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(await res.json().catch(() => ({})))).not.toContain(c.b.id);
    expect(await marksOf(c.b.id)).toEqual(before); expect(before).toHaveLength(2);
  });
  it("a hidden Avoid family mark: favorable false, POST 422, and B untouched", async () => {
    expect(await kiwiItem()).toMatchObject({ favorable: true });
    await mustInsert("food_membership_revisions", { user_id: c.a.id, name_norm: KIWI, status: "avoid", rev: 1 }, c.admin);
    const before = { a: await marksOf(c.a.id), b: await marksOf(c.b.id) };
    expect(await kiwiItem()).toMatchObject({ favorable: false }); resetRateLimits();
    const res = await POST(favorReq(c.a, `f:${KIWI}`));
    expect([res.status, (await res.json()).error]).toEqual([422, "nothing_to_favor"]);
    expect({ a: await marksOf(c.a.id), b: await marksOf(c.b.id) }).toEqual(before);
  });
});

import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, must, resetRateLimits } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { POST } from "@/app/api/shopping/focus/route";
import { POST as UNDO } from "@/app/api/shopping/focus/undo/route";
describe.skipIf(!LOCAL_READY)("shopping focus isolation (canary)", () => {
  let bAction = ""; const prevAccess = process.env.RECIPE_PLANNING_USER_IDS;
  const c = localPair("focus", routeAdmin, async ({ admin, a, b }) => {
    for (const acct of [a, b]) {
      await must(admin.from("user_settings").upsert({ user_id: acct.id, first_opened_at: new Date().toISOString() }));
    }
    process.env.RECIPE_PLANNING_USER_IDS = `${a.id},${b.id}`;
    bAction = ((await must(admin.rpc("shopping_focus_set",
      { p_user_id: b.id, p_until: new Date(Date.now() + 3 * 86_400_000).toISOString() }))).data as { actionId: string }).actionId;
  }, () => { process.env.RECIPE_PLANNING_USER_IDS = prevAccess; });
  const focusOf = async (id: string) => (await must(c.admin.from("user_settings")
    .select("shopping_focus_until,shopping_focus_action,shopping_focus_previous").eq("user_id", id).single())).data!;
  it("A's write lands on A's row only, even with B's id claimed", async () => {
    const before = await focusOf(c.b.id); resetRateLimits();
    expect((await POST(authReq(c.a, "/api/shopping/focus", { body: { on: true, days: 2 } }))).status).toBe(200);
    expect((await focusOf(c.a.id)).shopping_focus_until).not.toBeNull();
    expect((await POST(authReq(c.a, "/api/shopping/focus", { body: { on: false }, claimedId: c.b.id }))).status)
      .toBeGreaterThanOrEqual(400);
    expect(await focusOf(c.b.id)).toEqual(before);
  });
  it("A's Undo of B's action id is superseded and B is unchanged", async () => {
    const before = await focusOf(c.b.id); resetRateLimits();
    expect(await (await UNDO(authReq(c.a, "/api/shopping/focus/undo", { body: { actionId: bAction } }))).json())
      .toMatchObject({ status: "superseded" });
    expect(await focusOf(c.b.id)).toEqual(before);
  });
  it("A's session client cannot write a focus column, its own or B's", async () => {
    const before = { a: await focusOf(c.a.id), b: await focusOf(c.b.id) };
    expect((await c.a.client.from("user_settings").update({ shopping_focus_until: "2099-01-01T00:00:00Z" })
      .eq("user_id", c.a.id)).error?.code).toBe("42501");
    await c.a.client.from("user_settings").update({ shopping_focus_until: null }).eq("user_id", c.b.id);
    expect((await c.a.client.rpc("shopping_focus_set", { p_user_id: c.b.id, p_until: null })).error).not.toBeNull();
    expect({ a: await focusOf(c.a.id), b: await focusOf(c.b.id) }).toEqual(before);
  });
});

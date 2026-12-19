import "./local-only";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, mustInsert, resetRateLimits, rowsOf } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { POST as FEEDBACK } from "@/app/api/feedback/route";
describe.skipIf(!LOCAL_READY)("feedback store (canary)", () => {
  const canary = `canary-${crypto.randomUUID()}`;
  const c = localPair("feedback", routeAdmin, async ({ admin, b }) => {
    await mustInsert("feedback", { user_id: b.id, message: canary }, admin);
  });
  it("A's post lands under A only, and B's canary row is unchanged", async () => {
    const before = await rowsOf("feedback", c.b.id, "*", c.admin), body = { message: `from A ${canary}`, screen: "/foods" };
    resetRateLimits();
    expect((await FEEDBACK(authReq(c.a, "/api/feedback", { body, headers: { "x-real-ip": "10.0.0.8" } }))).status).toBe(201);
    expect(await rowsOf("feedback", c.b.id, "*", c.admin)).toEqual(before);
    expect(await rowsOf("feedback", c.a.id, "*", c.admin)).toEqual([expect.objectContaining({ user_id: c.a.id, ...body })]);
  });
  it("A's session client cannot write the table, for A or for B", async () => {
    for (const owner of [c.a.id, c.b.id]) {
      expect((await c.a.client.from("feedback").insert({ user_id: owner, message: "direct" })).error?.code).toBe("42501");
    }
    expect(await rowsOf("feedback", c.b.id, "*", c.admin)).toHaveLength(1);
  });
});

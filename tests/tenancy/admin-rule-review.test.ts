/** Spec 3.5 canary for `/api/constraints/review`; B's rule category is the canary. */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, must, type LocalAccount } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { GET, POST } from "@/app/api/constraints/review/route";
const req = (acct: LocalAccount, body?: unknown, claimedId?: string) =>
  authReq(acct, "/api/constraints/review", { body, claimedId });
describe.skipIf(!LOCAL_READY)("historical rule review isolation", () => {
  const c = localPair("rule-review", routeAdmin, async ({ admin, a, b }) => {
    await must(admin.from("constraint_profiles").insert([
      { user_id: a.id, avoid_allergens: ["gluten", "dairy"], banned_categories: [], rule_review_required: true },
      { user_id: b.id, avoid_allergens: [], banned_categories: ["beans"], rule_review_required: true },
    ]));
  });
  it("shows each account only its own candidates and denies direct marker edits", async () => {
    const [aRes, bRes] = await Promise.all([GET(req(c.a)), GET(req(c.b))]);
    expect([aRes.status, bRes.status]).toEqual([200, 200]);
    expect(await aRes.json()).toMatchObject({ required: true, candidateAllergens: ["gluten", "dairy"], candidateCategories: [] });
    expect(await bRes.json()).toMatchObject({ required: true, candidateAllergens: [], candidateCategories: ["beans"] });
    const marker = await c.a.client.from("constraint_profiles")
      .update({ rule_review_required: false, rule_reviewed_at: new Date().toISOString() }).eq("user_id", c.a.id);
    expect(marker.error).not.toBeNull();
    expect((await c.a.client.from("constraint_profiles").delete().eq("user_id", c.a.id)).error).not.toBeNull();
    const cross = await c.a.client.from("constraint_profiles")
      .update({ notes: "other account" }).eq("user_id", c.b.id).select("user_id");
    expect([cross.error, cross.data]).toEqual([null, []]);
  });
  it("requires the matching account and a current revision for atomic review", async () => {
    const choices = { baseRev: 1, choices: { allergens: { gluten: "keep", dairy: "remove" }, categories: {} } };
    expect((await POST(req(c.b, choices, c.a.id))).status).toBe(409);
    const done = await POST(req(c.a, choices));
    expect([done.status, await done.json()]).toEqual([200, expect.objectContaining({ status: "ok",
      review: expect.objectContaining({ required: false, rev: 2 }) })]);
    expect((await POST(req(c.a, choices))).status).toBe(409);
    const [aRow, bRow] = await Promise.all([
      c.admin.from("constraint_profiles").select("avoid_allergens,rule_review_required,rule_reviewed_at")
        .eq("user_id", c.a.id).single(),
      c.admin.from("constraint_profiles").select("banned_categories,rule_review_required,rule_reviewed_at")
        .eq("user_id", c.b.id).single(),
    ]);
    expect(aRow.data).toMatchObject({ avoid_allergens: ["gluten"], rule_review_required: false });
    expect(aRow.data?.rule_reviewed_at).toEqual(expect.any(String));
    expect(bRow.data).toMatchObject({ banned_categories: ["beans"], rule_review_required: true, rule_reviewed_at: null });
  });
});

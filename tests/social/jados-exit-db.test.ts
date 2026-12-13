/**
 * Leaving the community (JF-013) against a real PostgREST and Postgres. The member leaves through
 * the route with their own client, so the grants and row policies decide whether the write lands: an
 * update that matches no row returns no error, and tests/social/jados-exit.test.ts cannot see that.
 * Skips itself without a test database.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createTestUsers, HAS_BRANCH } from "../helpers/supabase";

const caller = vi.hoisted(() => ({ current: null as null | { userId: string; client: unknown } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", async (original) => ({
  ...(await original<typeof import("@/lib/server/auth")>()),
  requireUser: async () => caller.current,
}));
vi.mock("@/lib/server/ratelimit", async (original) => ({
  ...(await original<typeof import("@/lib/server/ratelimit")>()),
  enforceRateLimit: async () => undefined,
}));

type Person = { client: SupabaseClient; userId: string };
const ok = <T>({ data, error }: { data: T; error: unknown }): T => { if (error) throw error; return data; };

describe.skipIf(!HAS_BRANCH)("leaving the community on a real database", () => {
  let a: Person;
  let b: Person;
  let admin: SupabaseClient;
  const profile = { a: "", b: "" };

  async function clear() {
    for (const { userId } of [a, b]) {
      ok(await admin.schema("social").from("profiles").delete().eq("user_id", userId));
      ok(await admin.from("social_metric_consents").delete().eq("user_id", userId));
      ok(await admin.from("social_accounts").delete().eq("user_id", userId));
    }
  }
  async function join(who: Person, handle: string) {
    const id = randomUUID();
    ok(await who.client.from("social_accounts").insert({
      user_id: who.userId, public_profile_id: id, adult_verified: true, adult_birth_date: "1990-01-01",
      tribe: "sweet", social_opted_in: true,
    }));
    ok(await who.client.from("social_metric_consents").insert({
      user_id: who.userId, metric: "active_streak", enabled: true, enabled_at: new Date().toISOString(),
    }));
    ok(await admin.schema("social").from("profiles").insert({
      public_profile_id: id, user_id: who.userId, handle, display_name: handle, is_adult: true, is_active: true,
    }));
    ok(await admin.schema("social").from("posts").insert({
      author_profile_id: id, kind: "tip", caption: `by ${handle}`, tribe: "sweet", status: "published", spectrum_score: 50,
    }));
    return id;
  }
  async function leave(who: Person) {
    const { DELETE } = await import("@/app/api/social/profile/route");
    caller.current = who;
    return DELETE(new Request("http://localhost/api/social/profile", { method: "DELETE" }));
  }
  const account = async (who: Person) => ok(await admin.from("social_accounts")
    .select("social_opted_in, adult_verified").eq("user_id", who.userId).single());
  const consent = async (who: Person) => ok(await admin.from("social_metric_consents")
    .select("enabled, enabled_at, revoked_at").eq("user_id", who.userId).single());

  beforeAll(async () => { ({ a, b, admin } = await createTestUsers()); });
  beforeEach(async () => {
    await clear();
    const tag = randomUUID().slice(0, 8);
    profile.a = await join(a, `exit_a_${tag}`);
    profile.b = await join(b, `exit_b_${tag}`);
  });
  afterAll(async () => { if (admin) await clear(); });

  it("turns the member's own rows off, leaves everyone else's and keeps the content", async () => {
    const res = await leave(a);
    expect(res.status).toBe(200);
    expect(await account(a)).toEqual({ social_opted_in: false, adult_verified: true });
    expect(await consent(a)).toMatchObject({ enabled: false, enabled_at: null, revoked_at: expect.any(String) });
    expect(await account(b)).toMatchObject({ social_opted_in: true });
    expect(await consent(b)).toMatchObject({ enabled: true });
    const kept = ok(await admin.schema("social").from("profiles").select("is_active")
      .eq("public_profile_id", profile.a).single());
    expect(kept).toEqual({ is_active: true });
  });

  it("hides the profile and posts from another member, then shows them again on return", async () => {
    const { hydrateProfiles, listPosts } = await import("@/lib/server/social-store");
    const seen = async () => ({
      profiles: [...(await hydrateProfiles(admin, [profile.a, profile.b], profile.b)).keys()].sort(),
      authors: (await listPosts(admin, profile.b, { limit: 50 })).map((p) => p.author.publicProfileId)
        .filter((id) => id === profile.a || id === profile.b).sort(),
    });
    const both = [profile.a, profile.b].sort();
    expect(await seen()).toEqual({ profiles: both, authors: both });
    await leave(a);
    expect(await seen()).toEqual({ profiles: [profile.b], authors: [profile.b] });
    ok(await a.client.from("social_accounts").update({ social_opted_in: true }).eq("user_id", a.userId));
    expect(await seen()).toEqual({ profiles: both, authors: both });
  });

  it("gives another signed-in person no direct read or write of the leaver's rows", async () => {
    await leave(a);
    expect(ok(await b.client.from("social_accounts").select("user_id").eq("user_id", a.userId))).toEqual([]);
    await b.client.from("social_accounts").update({ social_opted_in: true }).eq("user_id", a.userId);
    expect(await account(a)).toMatchObject({ social_opted_in: false });
    const direct = await b.client.schema("social").from("posts").select("id").eq("author_profile_id", profile.a);
    expect(direct.error).not.toBeNull();
  });
});

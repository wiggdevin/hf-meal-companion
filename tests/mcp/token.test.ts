import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { withTokenUser } from "@/lib/server/privileged";
import { mintToken, toBytea } from "@/lib/server/tokens";

const [URL, KEY] = [process.env.SUPABASE_TEST_URL, process.env.SUPABASE_TEST_SERVICE_ROLE_KEY];
const ready = Boolean(URL && KEY);
const req = (raw: string) => new Request("https://app.test/api/mcp", { method: "POST", headers: { authorization: `Bearer ${raw}` } });

describe.skipIf(!ready)("api_tokens on a Supabase branch", () => {
  let [setup, userA, userB] = [null as unknown as SupabaseClient, "", ""];
  const [tokenA, tokenB, revoked, expired] = [mintToken(), mintToken(), mintToken(), mintToken()];

  beforeAll(async () => {
    vi.stubEnv("SUPABASE_URL", URL as string);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", KEY as string);
    setup = createClient(URL as string, KEY as string, { auth: { persistSession: false } });
    const [a, b] = await Promise.all(["a", "b"].map((k) =>
      setup.auth.admin.createUser({ email: `lane-b-${k}@example.test`, email_confirm: true })));
    expect(a.error).toBeNull();
    expect(b.error).toBeNull();
    [userA, userB] = [a.data.user!.id, b.data.user!.id];
    const { error } = await setup.from("api_tokens").insert([
      { label: "A full", user_id: userA, token_hash: toBytea(tokenA.hash), scopes: ["read", "log:write"] },
      { label: "B read", user_id: userB, token_hash: toBytea(tokenB.hash), scopes: ["read"] },
      { label: "A revoked", user_id: userA, token_hash: toBytea(revoked.hash), scopes: ["read"], revoked_at: new Date().toISOString() },
      { label: "A expired", user_id: userA, token_hash: toBytea(expired.hash), scopes: ["read"], expires_at: "2020-01-01T00:00:00Z" },
    ]);
    expect(error).toBeNull();
  });

  afterAll(async () => {
    if (!ready) return;
    await setup.from("api_tokens").delete().in("user_id", [userA, userB]);
    await Promise.all([userA, userB].map((id) => setup.auth.admin.deleteUser(id)));
    vi.unstubAllEnvs();
  });

  it("isolates users, rejects invalid/under-scoped tokens, and bumps last_used_at", async () => {
    const [seenA, seenB] = await Promise.all([tokenA, tokenB].map((t) => withTokenUser(req(t.raw), "read", async (c) => c.userId)));
    expect([seenA, seenB]).toEqual([userA, userB]);
    expect(seenA).not.toBe(seenB);
    for (const raw of [revoked.raw, expired.raw, mintToken().raw]) {
      await expect(withTokenUser(req(raw), "read", async () => "reached")).rejects.toMatchObject({ status: 401 });
    }
    await expect(withTokenUser(req(tokenB.raw), "log:write", async () => "reached")).rejects.toMatchObject({ status: 403 });
    await withTokenUser(req(tokenA.raw), "read", async () => "ok");
    const { data, error } = await setup.from("api_tokens").select("last_used_at").eq("token_hash", toBytea(tokenA.hash)).single();
    expect(error).toBeNull();
    expect(typeof data?.last_used_at).toBe("string");
  });
});

// Phase 7 branch integration cases (1–8), skipped unless SUPABASE_TEST_URL is set.
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as coachPOST } from "@/app/api/coach/route";
import { PUT as constraintsPUT } from "@/app/api/constraints/route";
import type { generateStructured } from "@/lib/ai/adapter";
import { isReask } from "@/lib/coach/reask";
import { registerCoachTools } from "@/lib/mcp/coach-tools";
import { reserveTurn } from "@/lib/server/coach";
import { runTurn } from "@/lib/server/coach-turn";
import { withTokenUser } from "@/lib/server/privileged";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { mintToken, toBytea } from "@/lib/server/tokens";
import { cookieJar, createRequestClient } from "@/lib/supabase/server";
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import { TEST_PROFILE } from "../helpers/constraint-profile";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";

const when = HAS_BRANCH ? describe : describe.skip;
type Content = { content: { type: "text"; text: string }[] };
const jsonReq = (path: string, method: string, body: unknown, cookie: string) => new Request(`https://app.test${path}`, {
  method, headers: { "content-type": "application/json", cookie, ...accountHeaderFromCookie(cookie) }, body: JSON.stringify(body) });
const bearer = (raw: string) => new Request("https://app.test/api/mcp", {
  method: "POST", headers: { authorization: `Bearer ${raw}`, "content-type": "application/json" }, body: "{}" });
async function cookieHeaderFor(client: SupabaseClient) {
  const s = (await client.auth.getSession()).data.session!;
  const seed = new Request("https://app.test/seed");
  await createRequestClient(seed).auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
  return cookieJar(seed).map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ");
}

when("Phase 7 on a Supabase branch", () => {
  let users: Awaited<ReturnType<typeof createTestUsers>>;
  let aId = ""; let aCookie = "";
  const count = async (table: string, col: string, val: string) =>
    ((await users.admin.from(table).select(col).eq(col, val)).data ?? []).length;
  const assistantCount = async (uid: string) => {
    const { data, error } = await users.admin.from("coach_messages").select("id").eq("user_id", uid).eq("role", "assistant");
    expect(error).toBeNull(); return (data ?? []).length;
  };
  const seedProfile = (extra: object = {}) => users.admin.from("constraint_profiles").insert({
    user_id: aId, rev: 1, conditions: [], notes: null, avoid_allergens: ["gluten", "dairy", "apple"],
    avoid_food_ref_ids: [], banned_categories: ["simple_sugars"], ...extra });

  beforeAll(async () => {
    Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: process.env.SUPABASE_TEST_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_TEST_ANON_KEY,
      SUPABASE_URL: process.env.SUPABASE_TEST_URL, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_TEST_SERVICE_ROLE_KEY,
      COACH_ENABLED: "1" });
    users = await createTestUsers(); aId = users.a.userId;
    await resetUser(users.a.userId); await resetUser(users.b.userId);
    aCookie = await cookieHeaderFor(users.a.client);
  });
  beforeEach(() => resetRateLimits());

  it("1. denies user B every read/write/delete on coach tables", async () => {
    const thread = await users.admin.from("coach_threads").insert({ user_id: aId, kind: "chat", title: "A" }).select("id").single();
    for (const t of ["coach_threads", "coach_messages", "constraint_profiles"]) {
      expect((await users.b.client.from(t).select("*")).data ?? [], t).toHaveLength(0);
    }
    expect((await users.b.client.from("coach_threads").update({ deleted_at: new Date().toISOString() })
      .eq("id", thread.data!.id).select("id")).data ?? []).toHaveLength(0);
  });

  it("2. read-scoped token may get_constraints and may not set_constraints", async () => {
    await resetUser(aId);
    expect((await users.admin.from("constraint_profiles").insert({ user_id: aId, rev: 1, conditions: [], notes: null, ...TEST_PROFILE })).error).toBeNull();
    const token = mintToken();
    expect((await users.admin.from("api_tokens").insert({ user_id: aId, label: "read", token_hash: toBytea(token.hash), scopes: ["read"] })).error).toBeNull();
    const handlers = new Map<string, (args: never) => Promise<Content>>();
    registerCoachTools({ registerTool: (n: string, _c: unknown, h: (a: never) => Promise<Content>) => handlers.set(n, h) } as never,
      { userId: aId, admin: users.admin });
    const got = await withTokenUser(bearer(token.raw), "read", async () => handlers.get("get_constraints")!(undefined as never));
    expect(JSON.parse(got.content[0].text)).toMatchObject({ profile: { avoid_allergens: TEST_PROFILE.avoid_allergens }, rev: 1 });
    const denied = await withTokenUser(bearer(token.raw), "constraints:write",
      async () => handlers.get("set_constraints")!(undefined as never)).catch((e) => e);
    expect(denied).toMatchObject({ status: 403, code: "forbidden" });
    expect((await users.admin.from("constraint_profiles").select("rev").eq("user_id", aId)).data).toEqual([{ rev: 1 }]);
  });

  it("3. stale baseRev conflicts; removing dairy succeeds (no floor)", async () => {
    await resetUser(aId); expect((await seedProfile({ conditions: ["ulcerative colitis"] })).error).toBeNull();
    expect((await users.admin.from("constraint_profiles").select("rev").eq("user_id", aId)).data).toHaveLength(1);
    const conflict = await constraintsPUT(jsonReq("/api/constraints", "PUT", { baseRev: 0, conditions: ["ulcerative colitis"] }, aCookie));
    expect(conflict.status).toBe(409); expect(await conflict.json()).toMatchObject({ status: "conflict", current_rev: 1 });
    expect((await users.admin.from("constraint_profiles").select("rev").eq("user_id", aId)).data).toEqual([{ rev: 1 }]);
    const ok = await constraintsPUT(jsonReq("/api/constraints", "PUT", { baseRev: 1, avoidAllergens: ["gluten", "apple"] }, aCookie));
    expect(ok.status).toBe(200); expect(await ok.json()).toMatchObject({ status: "ok", rev: 2, profile: { avoid_allergens: ["gluten", "apple"] } });
    expect((await users.admin.from("constraint_profiles").select("rev, avoid_allergens").eq("user_id", aId)).data)
      .toEqual([{ rev: 2, avoid_allergens: ["gluten", "apple"] }]);
  });

  it("4. repeated messageId returns stored turn without extra ai_calls", async () => {
    await resetUser(aId);
    const gen = vi.fn(async () => ({ kind: "final", text: "Eat rice.", suggestions: [] }));
    const req = { threadId: null, messageId: crypto.randomUUID(), text: "what should I eat now" };
    const first = await runTurn(users.a.client, users.admin, aId, req, { generate: gen as unknown as typeof generateStructured });
    const [calls, msgs] = [await count("ai_calls", "user_id", aId), await count("coach_messages", "user_id", aId)];
    expect(first.messages).toHaveLength(2);
    const second = await runTurn(users.a.client, users.admin, aId, req, { generate: gen as unknown as typeof generateStructured });
    expect(gen).toHaveBeenCalledTimes(1); expect(second.threadId).toBe(first.threadId);
    expect(second.messages).toHaveLength(first.messages.length);
    expect([await count("ai_calls", "user_id", aId), await count("coach_messages", "user_id", aId)]).toEqual([calls, msgs]);
  });

  it("5. dairy suggestion is rejected with no cards/actions/draft", async () => {
    await resetUser(aId); const dairyRef = crypto.randomUUID(); await seedProfile({ avoid_food_ref_ids: [dairyRef] });
    const gen = vi.fn().mockResolvedValueOnce({ kind: "tool", calls: [{ name: "draft_log_entry",
      args: { slot: "meal-1", items: [{ name: "yoghurt", grams: 200 }] } }] })
      .mockResolvedValueOnce({ kind: "final", text: "Yoghurt is not one for today.", suggestions: [{ name: "yoghurt", foodRefId: dairyRef, grams: 200 }] });
    const res = await runTurn(users.a.client, users.admin, aId, { threadId: null, messageId: crypto.randomUUID(), text: "can I have yoghurt" },
      { generate: gen as unknown as typeof generateStructured, ports: { searchFoods: async () =>
        [{ foodRefId: dairyRef, name: "yoghurt", brand: null, kcalPer100g: 60, prefStatus: "avoid" as const }] } });
    expect(isReask(res.messages.at(-1)!.content)).toBe(true);
    expect([res.suggestions, res.actions, res.draft]).toEqual([[], [], null]);
    const { data, error } = await users.admin.from("coach_messages").select("policy_checks").eq("user_id", aId).eq("id", res.messages.at(-1)!.id).single();
    expect(error).toBeNull();
    expect(((data?.policy_checks ?? []) as { name?: string; verdict?: string; reason?: string | null }[])
      .find((c) => c.name === "yoghurt" && c.verdict === "blocked")?.reason).toBeTruthy();
  });

  it("5b. returns an action and writes no log_entries or plan_days", async () => {
    await resetUser(aId); const [logs, plans, ref] = [await count("log_entries", "user_id", aId), await count("plan_days", "user_id", aId), crypto.randomUUID()];
    const res = await runTurn(users.a.client, users.admin, aId, { threadId: null, messageId: crypto.randomUUID(), text: "I ate 150 grams of rice" },
      { generate: vi.fn(async () => ({ kind: "final", text: "I logged breakfast.", actions: [{ kind: "log_meal", date: "2026-09-16",
        slot: "meal-1", items: [{ name: "rice", grams: 150 }] }] })) as unknown as typeof generateStructured,
      ports: { searchFoods: async () => [{ foodRefId: ref, name: "rice", brand: null, kcalPer100g: 130, prefStatus: "eats" as const }] } });
    expect(res.actions).toHaveLength(1);
    expect([await count("log_entries", "user_id", aId), await count("plan_days", "user_id", aId)]).toEqual([logs, plans]);
  });

  it("6. both providers failing returns 503 with no assistant row", async () => {
    await resetUser(aId); const before = await count("coach_messages", "user_id", aId);
    const gen = vi.fn(async () => { throw new Error("nous 500; gemini 500"); });
    const err = await runTurn(users.a.client, users.admin, aId, { threadId: null, messageId: crypto.randomUUID(), text: "what should I eat now" },
      { generate: gen as unknown as typeof generateStructured }).catch((e) => e);
    expect(err).toMatchObject({ status: 503, code: "coach_unavailable" }); expect(gen).toHaveBeenCalled();
    expect(await count("coach_messages", "user_id", aId)).toBe(before); expect(await assistantCount(aId)).toBe(0);
  });

  it("7. eleventh turn in an hour returns 429 with retryAfterSeconds", async () => {
    await resetUser(aId); for (let i = 0; i < 10; i += 1) await reserveTurn(aId);
    const before = await count("coach_messages", "user_id", aId);
    const res = await coachPOST(jsonReq("/api/coach", "POST", { threadId: null, messageId: crypto.randomUUID(), text: "what should I eat now" }, aCookie));
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string; retryAfterSeconds: number };
    expect(body.error).toBe("rate_limited"); expect(body.retryAfterSeconds).toBeGreaterThan(0);
    expect(res.headers.get("retry-after")).toBe(String(body.retryAfterSeconds));
    expect(await count("coach_messages", "user_id", aId)).toBe(before);
  });

  it("8. gut notes without provider attestation return 503 nous_unconfirmed", async () => {
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", ""); await resetUser(aId);
    await seedProfile({ conditions: ["ulcerative colitis"], notes: "flare last Tuesday" });
    const before = await count("coach_messages", "user_id", aId);
    const res = await coachPOST(jsonReq("/api/coach", "POST", { threadId: null, messageId: crypto.randomUUID(), text: "what should I eat now" }, aCookie));
    expect(res.status).toBe(503); expect(await res.json()).toMatchObject({ error: "nous_unconfirmed" });
    expect(await count("coach_messages", "user_id", aId)).toBe(before); expect(await assistantCount(aId)).toBe(0);
    vi.unstubAllEnvs();
  });
});

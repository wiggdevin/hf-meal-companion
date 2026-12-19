import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET } from "@/app/api/recipes/route";
import { seedPilotCatalog } from "@/lib/server/recipe-catalog-seed";
import { loadRecipeCandidates } from "@/lib/server/recipe-candidates";
import { cookieJar, createRequestClient } from "@/lib/supabase/server";
import { HAS_BRANCH, adminClient, userClient, type TestUser } from "../helpers/supabase";

const fullWish = "can you please search for amazing stew recipes that I can eat for dinner";

describe.skipIf(!HAS_BRANCH)("authenticated recipe search HTTP boundary", () => {
  let user: TestUser; let client: SupabaseClient; let cookie = "";
  const old = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    RECIPE_PLANNING_USER_IDS: process.env.RECIPE_PLANNING_USER_IDS,
  };
  const req = (params: Record<string, string>) => GET(new Request(
    `https://app.test/api/recipes?${new URLSearchParams(params)}`, { headers: { cookie, "x-smc-account": user.id } }));

  beforeAll(async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_TEST_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_TEST_ANON_KEY;
    const password = `test-${crypto.randomUUID()}`;
    const created = await adminClient().auth.admin.createUser({
      email: `recipe-search-${crypto.randomUUID()}@meal-companion.test`, password, email_confirm: true,
    });
    if (created.error || !created.data.user) throw created.error ?? new Error("Test user missing");
    user = { id: created.data.user.id, email: created.data.user.email!, password };
    process.env.RECIPE_PLANNING_USER_IDS = user.id;
    client = await userClient(user);
    await seedPilotCatalog(adminClient());
    const { data } = await client.auth.getSession();
    if (!data.session) throw new Error("Test session missing");
    const seed = new Request("https://app.test/seed");
    await createRequestClient(seed).auth.setSession({
      access_token: data.session.access_token, refresh_token: data.session.refresh_token,
    });
    cookie = cookieJar(seed).map((e) => `${e.name}=${encodeURIComponent(e.value)}`).join("; ");
  });

  afterAll(async () => {
    if (user?.id) await adminClient().auth.admin.deleteUser(user.id);
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });

  it("ranks real stews, honors filters/inference/unknown words, refuses exclusions, and handles empty cuisine", async () => {
    const cands = await loadRecipeCandidates(client, user.id, { query: fullWish, limit: 3 });
    expect(cands.candidates.length).toBeGreaterThan(0);
    expect([cands.candidates[0].dishTags.includes("stew"), cands.exactMatch]).toEqual([true, true]);

    const stew = await req({ q: fullWish });
    const stewBody = await stew.json();
    expect([stew.status, stewBody.exactMatch, stewBody.recipes[0].dishTags.includes("stew")]).toEqual([200, true, true]);
    expect(stewBody.count).toBeGreaterThan(0);

    for (const params of [
      { q: fullWish, cuisine: "Mediterranean", maxMinutes: "30" },
      { q: "Find a Mediterranean stew for dinner under 30 minutes" },
    ] as Record<string, string>[]) {
      const res = await req(params);
      expect([res.status, (await res.json()).recipes[0].name]).toEqual([200, "Chickpea and spinach stew"]);
    }

    const noCook = await req({ q: fullWish, effort: "none" });
    const noCookBody = await noCook.json();
    expect([noCook.status, noCookBody.exactMatch,
      noCookBody.recipes.every((r: { effort: string }) => r.effort === "none")]).toEqual([200, false, true]);

    const [unknown, all] = [await req({ q: "zxqnotfood recipe" }), await req({ q: "" })];
    const unknownBody = await unknown.json();
    expect([unknown.status, unknownBody.count, unknownBody.exactMatch]).toEqual([200, (await all.json()).count, false]);

    const excl = await req({ q: "stew without onions" });
    expect([excl.status, (await excl.json()).error]).toEqual([422, "unsupported_exclusion"]);

    const italian = await req({ q: "", cuisine: "Italian", limit: "10" });
    const italianBody = await italian.json();
    expect(italian.status).toBe(200);
    expect(italianBody.recipes.map((r: { name: string }) => r.name)).toContain("Tomato and red pepper pasta");
    expect(italianBody.recipes.every((r: { cuisine: string }) => /italian/i.test(r.cuisine))).toBe(true);

    const chinese = await req({ q: "", cuisine: "Chinese" });
    const chineseBody = await chinese.json();
    expect([chinese.status, chineseBody.recipes, chineseBody.count, chineseBody.error]).toEqual([200, [], 0, undefined]);
    expect(JSON.stringify(chineseBody)).not.toContain("cannot_match_any_requests");
  });
});

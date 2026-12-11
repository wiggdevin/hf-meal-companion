/**
 * Phase 20 1a, spec D9: `/api/shopping/aisles` on a local database. A move is saved, read back,
 * replaced and reset for the signed-in account only; a key that is not already normalized, an
 * unknown section and an account without Shopping access are refused. Owner-only RLS on the table
 * itself is proved by tests/tenancy/table-matrix.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookieJar, createRequestClient } from "@/lib/supabase/server";
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import { adminClient as testAdmin } from "@/tests/helpers/supabase";
import { DELETE, GET, PUT } from "@/app/api/shopping/aisles/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const url = process.env.SUPABASE_TEST_URL ?? "";
const anonKey = process.env.SUPABASE_TEST_ANON_KEY ?? "";
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? "";
const LOCAL = url.startsWith("http://127.0.0.1") && Boolean(anonKey && serviceKey);

type Account = { id: string; cookie: string };

describe.skipIf(!LOCAL)("section override routes", () => {
  let admin: SupabaseClient;
  let a: Account;
  let b: Account;
  const ids: string[] = [];
  const previousAccess = process.env.RECIPE_PLANNING_USER_IDS;

  async function createAccount(label: string): Promise<Account> {
    const email = `aisles-${label}-${crypto.randomUUID()}@example.test`;
    const password = `local-${crypto.randomUUID()}-A1!`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw created.error ?? new Error("user create failed");
    ids.push(created.data.user.id);
    const client = createClient(url, anonKey, { auth: { persistSession: false } });
    const signed = await client.auth.signInWithPassword({ email, password });
    if (signed.error) throw signed.error;
    const session = signed.data.session!;
    const seed = new Request("https://app.test/seed");
    await createRequestClient(seed).auth.setSession({
      access_token: session.access_token, refresh_token: session.refresh_token,
    });
    const cookie = cookieJar(seed).map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ");
    return { id: created.data.user.id, cookie };
  }

  const call = (account: Account, method: string, body?: unknown) =>
    new Request("https://app.test/api/shopping/aisles", {
      method,
      headers: { cookie: account.cookie, ...accountHeaderFromCookie(account.cookie),
        "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const overridesOf = async (account: Account) => (await (await GET(call(account, "GET"))).json()).overrides;

  beforeAll(async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = url;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = anonKey;
    admin = testAdmin();
    [a, b] = await Promise.all([createAccount("a"), createAccount("b")]);
    process.env.RECIPE_PLANNING_USER_IDS = a.id;
  });

  afterAll(async () => {
    process.env.RECIPE_PLANNING_USER_IDS = previousAccess;
    for (const id of ids) await admin.auth.admin.deleteUser(id);
  });

  it("saves, replaces and resets a move for the account", async () => {
    resetRateLimits();
    expect((await PUT(call(a, "PUT", { nameKey: "tofu firm", section: "protein" }))).status).toBe(200);
    expect(await overridesOf(a)).toEqual([{ nameKey: "tofu firm", section: "protein" }]);
    expect((await PUT(call(a, "PUT", { nameKey: "tofu firm", section: "frozen" }))).status).toBe(200);
    expect(await overridesOf(a)).toEqual([{ nameKey: "tofu firm", section: "frozen" }]);
    expect((await DELETE(call(a, "DELETE", { nameKey: "tofu firm" }))).status).toBe(200);
    expect(await overridesOf(a)).toEqual([]);
  });

  it("refuses a key that is not normalized and an unknown section", async () => {
    resetRateLimits();
    expect((await PUT(call(a, "PUT", { nameKey: "Tofu  Firm", section: "produce" }))).status).toBe(400);
    expect((await PUT(call(a, "PUT", { nameKey: "tofu", section: "deli" }))).status).toBe(400);
    expect(await overridesOf(a)).toEqual([]);
  });

  it("answers 404 recipe_pilot_unavailable without Shopping access", async () => {
    resetRateLimits();
    const res = await PUT(call(b, "PUT", { nameKey: "rice", section: "grains" }));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "recipe_pilot_unavailable" });
  });
});

/** Phase 20 1a, D9: `/api/shopping/aisles` on a local database (RLS in tests/tenancy/table-matrix.test.ts). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookieJar, createRequestClient } from "@/lib/supabase/server";
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import { adminClient as testAdmin } from "@/tests/helpers/supabase";
import { DELETE, GET, PUT } from "@/app/api/shopping/aisles/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const [url, anonKey, serviceKey] = [process.env.SUPABASE_TEST_URL ?? "",
  process.env.SUPABASE_TEST_ANON_KEY ?? "", process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? ""];
const LOCAL = url.startsWith("http://127.0.0.1") && Boolean(anonKey && serviceKey);
type Account = { id: string; cookie: string };

describe.skipIf(!LOCAL)("section override routes", () => {
  let admin: SupabaseClient, a: Account, b: Account;
  const ids: string[] = [];
  const previousAccess = process.env.RECIPE_PLANNING_USER_IDS;
  async function createAccount(label: string): Promise<Account> {
    const [email, password] = [`aisles-${label}-${crypto.randomUUID()}@example.test`, `local-${crypto.randomUUID()}-A1!`];
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw created.error ?? new Error("user create failed");
    ids.push(created.data.user.id);
    const signed = await createClient(url, anonKey, { auth: { persistSession: false } }).auth
      .signInWithPassword({ email, password });
    if (signed.error) throw signed.error;
    const seed = new Request("https://app.test/seed");
    await createRequestClient(seed).auth.setSession(signed.data.session!);
    return { id: created.data.user.id, cookie: cookieJar(seed).map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ") };
  }
  const call = (account: Account, method: string, body?: unknown) => new Request("https://app.test/api/shopping/aisles", {
    method, headers: { cookie: account.cookie, ...accountHeaderFromCookie(account.cookie), "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const overridesOf = async (account: Account) => (await (await GET(call(account, "GET"))).json()).overrides;
  beforeAll(async () => {
    Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: anonKey });
    admin = testAdmin();
    [a, b] = await Promise.all([createAccount("a"), createAccount("b")]);
    process.env.RECIPE_PLANNING_USER_IDS = a.id;
  });
  afterAll(async () => {
    process.env.RECIPE_PLANNING_USER_IDS = previousAccess;
    for (const id of ids) await admin.auth.admin.deleteUser(id);
  });
  it("saves, replaces, resets, and refuses invalid keys, unknown sections, and ungranted accounts", async () => {
    resetRateLimits();
    for (const section of ["protein", "frozen"]) {
      expect((await PUT(call(a, "PUT", { nameKey: "tofu firm", section }))).status).toBe(200);
      expect(await overridesOf(a)).toEqual([{ nameKey: "tofu firm", section }]);
    }
    expect((await DELETE(call(a, "DELETE", { nameKey: "tofu firm" }))).status).toBe(200);
    expect([(await PUT(call(a, "PUT", { nameKey: "Tofu  Firm", section: "produce" }))).status,
      (await PUT(call(a, "PUT", { nameKey: "tofu", section: "deli" }))).status, await overridesOf(a)])
      .toEqual([400, 400, []]);
    const res = await PUT(call(b, "PUT", { nameKey: "rice", section: "grains" }));
    expect([res.status, await res.json()]).toEqual([404, expect.objectContaining({ error: "recipe_pilot_unavailable" })]);
  });
});

/**
 * Spec 3.5 canary for lib/server/price-book.ts (Phase 20 1a, spec D10, migration 20270111090000):
 * the service-role record and delete of `user_price_quotes`, reached through
 * `POST /api/shopping/prices` and `DELETE /api/shopping/prices/:id`. B's quote is the canary: A's
 * save lands on A's row only, A's delete of B's quote is 404 and leaves it, A's GET never returns
 * it, and A's session client can neither write a quote nor run either function. Also proves the
 * route contract: 404 `price_book_unavailable` with the flag off, 201 then 200 for a repeated
 * request id, 409 for the same id with a different price, and a deleted quote that a late retry
 * answers without bringing back.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookieJar, createRequestClient } from "@/lib/supabase/server";
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import { adminClient as testAdmin } from "@/tests/helpers/supabase";

const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));

import { GET, POST } from "@/app/api/shopping/prices/route";
import { DELETE } from "@/app/api/shopping/prices/[id]/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const url = process.env.SUPABASE_TEST_URL ?? "";
const anonKey = process.env.SUPABASE_TEST_ANON_KEY ?? "";
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? "";
const LOCAL = url.startsWith("http://127.0.0.1") && Boolean(anonKey && serviceKey);

type Account = { id: string; client: SupabaseClient; cookie: string };

async function cookieFor(client: SupabaseClient): Promise<string> {
  const { data } = await client.auth.getSession();
  const session = data.session!;
  const seed = new Request("https://app.test/seed");
  await createRequestClient(seed).auth.setSession({
    access_token: session.access_token, refresh_token: session.refresh_token,
  });
  return cookieJar(seed).map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ");
}

function request(account: Account, path: string, method: string, body?: unknown, claimedId?: string): Request {
  return new Request(`https://app.test${path}`, {
    method,
    headers: { cookie: account.cookie, ...accountHeaderFromCookie(account.cookie),
      ...(claimedId ? { "x-smc-account": claimedId } : {}), "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const price = (amount = 3.49) => ({ requestId: crypto.randomUUID(), key: "name:rolled oats",
  name: "Rolled oats", basis: "package", amount, quantity: 1, unit: "kg", currency: "USD" });

describe.skipIf(!LOCAL)("price book isolation (canary)", () => {
  let admin: SupabaseClient;
  let a: Account;
  let b: Account;
  let bQuote = "";
  const ids: string[] = [];
  const previous = { access: process.env.RECIPE_PLANNING_USER_IDS, flag: process.env.PRICE_BOOK_ENABLED };

  async function createAccount(label: string): Promise<Account> {
    const email = `prices-${label}-${crypto.randomUUID()}@example.test`;
    const password = `local-${crypto.randomUUID()}-A1!`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw created.error ?? new Error("user create failed");
    ids.push(created.data.user.id);
    const client = createClient(url, anonKey, { auth: { persistSession: false } });
    const signed = await client.auth.signInWithPassword({ email, password });
    if (signed.error) throw signed.error;
    return { id: created.data.user.id, client, cookie: await cookieFor(client) };
  }

  async function quotesOf(id: string) {
    const { data, error } = await admin.from("user_price_quotes")
      .select("id,amount,source,deleted_at").eq("user_id", id).order("id");
    if (error) throw error;
    return data;
  }

  beforeAll(async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = url;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = anonKey;
    admin = testAdmin();
    routeAdmin.client = admin;
    [a, b] = await Promise.all([createAccount("a"), createAccount("b")]);
    process.env.RECIPE_PLANNING_USER_IDS = `${a.id},${b.id}`;
    process.env.PRICE_BOOK_ENABLED = "true";
    resetRateLimits();
    const saved = await POST(request(b, "/api/shopping/prices", "POST", price(9.99)));
    expect(saved.status).toBe(201);
    bQuote = (await saved.json()).quote.id;
  });

  afterAll(async () => {
    process.env.RECIPE_PLANNING_USER_IDS = previous.access;
    process.env.PRICE_BOOK_ENABLED = previous.flag;
    for (const id of ids) await admin.auth.admin.deleteUser(id);
  });

  it("answers 404 price_book_unavailable with the flag off", async () => {
    process.env.PRICE_BOOK_ENABLED = "";
    try {
      resetRateLimits();
      const res = await GET(request(a, "/api/shopping/prices", "GET"));
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ error: "price_book_unavailable" });
    } finally { process.env.PRICE_BOOK_ENABLED = "true"; }
  });

  it("A's save lands on A's row only, as manual, even with B's id claimed", async () => {
    const before = await quotesOf(b.id);
    resetRateLimits();
    const body = { ...price(), source: "crowd" };
    expect((await POST(request(a, "/api/shopping/prices", "POST", body))).status).toBe(400);
    const res = await POST(request(a, "/api/shopping/prices", "POST", price()));
    expect(res.status).toBe(201);
    expect((await quotesOf(a.id)).every((row) => row.source === "manual")).toBe(true);
    expect((await POST(request(a, "/api/shopping/prices", "POST", price(), b.id))).status)
      .toBeGreaterThanOrEqual(400);
    expect(await quotesOf(b.id)).toEqual(before);
  });

  it("replays a repeated request id, refuses a changed one, and keeps a deleted quote deleted", async () => {
    resetRateLimits();
    const body = price(4.25);
    const first = await POST(request(a, "/api/shopping/prices", "POST", body));
    expect(first.status).toBe(201);
    const quote = (await first.json()).quote;
    const again = await POST(request(a, "/api/shopping/prices", "POST", body));
    expect(again.status).toBe(200);
    expect((await again.json()).quote.id).toBe(quote.id);
    expect((await POST(request(a, "/api/shopping/prices", "POST", { ...body, amount: 5 }))).status).toBe(409);
    expect((await DELETE(request(a, `/api/shopping/prices/${quote.id}`, "DELETE"), params(quote.id))).status)
      .toBe(200);
    const late = await POST(request(a, "/api/shopping/prices", "POST", body));
    expect(late.status).toBe(200);
    const listed = await (await GET(request(a, "/api/shopping/prices", "GET"))).json();
    expect(listed.quotes.map((q: { id: string }) => q.id)).not.toContain(quote.id);
  });

  it("A cannot delete or read B's quote", async () => {
    const before = await quotesOf(b.id);
    resetRateLimits();
    expect((await DELETE(request(a, `/api/shopping/prices/${bQuote}`, "DELETE"), params(bQuote))).status)
      .toBe(404);
    const listed = await (await GET(request(a, "/api/shopping/prices", "GET"))).json();
    expect(listed.quotes.map((q: { id: string }) => q.id)).not.toContain(bQuote);
    expect(await quotesOf(b.id)).toEqual(before);
  });

  it("A's session client cannot write a quote or run either function", async () => {
    const before = { a: await quotesOf(a.id), b: await quotesOf(b.id) };
    const insert = await a.client.from("user_price_quotes").insert({ user_id: a.id,
      request_id: crypto.randomUUID(), request_fingerprint: "x", food_key: "name:x", name: "x",
      basis: "each", amount: 1, quantity: 1, unit: "each", currency: "USD",
      observed_at: new Date().toISOString(), source: "crowd" });
    expect(insert.error).not.toBeNull();
    await a.client.from("user_price_quotes").update({ amount: 1 }).eq("id", bQuote);
    expect((await a.client.rpc("shopping_price_quote_delete", { p_user_id: b.id, p_id: bQuote })).error)
      .not.toBeNull();
    expect({ a: await quotesOf(a.id), b: await quotesOf(b.id) }).toEqual(before);
  });
});

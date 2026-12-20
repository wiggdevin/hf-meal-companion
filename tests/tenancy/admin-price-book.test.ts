import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, must, resetRateLimits, type LocalAccount } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { GET, POST } from "@/app/api/shopping/prices/route";
import { DELETE } from "@/app/api/shopping/prices/[id]/route";
const PATH = "/api/shopping/prices", params = (id: string) => ({ params: Promise.resolve({ id }) });
const price = (amount = 3.49) => ({ requestId: crypto.randomUUID(), key: "name:rolled oats",
  name: "Rolled oats", basis: "package", amount, quantity: 1, unit: "kg", currency: "USD" });
const req = (acct: LocalAccount, path: string, method: string, body?: unknown, claimedId?: string) =>
  authReq(acct, path, { method, body, claimedId });
describe.skipIf(!LOCAL_READY)("price book isolation (canary)", () => {
  let bQuote = "";
  const prev = { access: process.env.RECIPE_PLANNING_USER_IDS, flag: process.env.PRICE_BOOK_ENABLED };
  const c = localPair("prices", routeAdmin, async ({ a, b }) => {
    process.env.RECIPE_PLANNING_USER_IDS = `${a.id},${b.id}`; process.env.PRICE_BOOK_ENABLED = "true"; resetRateLimits();
    const saved = await POST(req(b, PATH, "POST", price(9.99))); expect(saved.status).toBe(201);
    bQuote = (await saved.json()).quote.id;
  }, () => { process.env.RECIPE_PLANNING_USER_IDS = prev.access; process.env.PRICE_BOOK_ENABLED = prev.flag; });
  const postA = (body: unknown, claimedId?: string) => POST(req(c.a, PATH, "POST", body, claimedId));
  const delA = (id: string) => DELETE(req(c.a, `${PATH}/${id}`, "DELETE"), params(id));
  const quotesOf = async (id: string) =>
    (await must(c.admin.from("user_price_quotes").select("id,amount,source,deleted_at").eq("user_id", id).order("id"))).data;
  const listedIds = async () => (await (await GET(req(c.a, PATH, "GET"))).json()).quotes.map((q: { id: string }) => q.id);
  it("answers 404 price_book_unavailable with the flag off", async () => {
    process.env.PRICE_BOOK_ENABLED = "";
    try {
      resetRateLimits(); const res = await GET(req(c.a, PATH, "GET"));
      expect([res.status, await res.json()]).toEqual([404, expect.objectContaining({ error: "price_book_unavailable" })]);
    } finally { process.env.PRICE_BOOK_ENABLED = "true"; }
  });
  it("A's save lands on A's row only, as manual, even with B's id claimed", async () => {
    const before = await quotesOf(c.b.id); resetRateLimits();
    expect((await postA({ ...price(), source: "crowd" })).status).toBe(400);
    expect((await postA(price())).status).toBe(201);
    expect((await quotesOf(c.a.id))!.every((r) => r.source === "manual")).toBe(true);
    expect((await postA(price(), c.b.id)).status).toBeGreaterThanOrEqual(400);
    expect(await quotesOf(c.b.id)).toEqual(before);
  });
  it("replays a repeated request id, refuses a changed one, and keeps a deleted quote deleted", async () => {
    resetRateLimits(); const body = price(4.25), first = await postA(body); expect(first.status).toBe(201);
    const quote = (await first.json()).quote, again = await postA(body);
    expect([again.status, (await again.json()).quote.id]).toEqual([200, quote.id]);
    expect((await postA({ ...body, amount: 5 })).status).toBe(409);
    expect([(await delA(quote.id)).status, (await postA(body)).status]).toEqual([200, 200]);
    expect(await listedIds()).not.toContain(quote.id);
  });
  it("A cannot delete or read B's quote", async () => {
    const before = await quotesOf(c.b.id); resetRateLimits();
    expect((await delA(bQuote)).status).toBe(404);
    expect(await listedIds()).not.toContain(bQuote);
    expect(await quotesOf(c.b.id)).toEqual(before);
  });
  it("A's session client cannot write a quote or run either function", async () => {
    const before = { a: await quotesOf(c.a.id), b: await quotesOf(c.b.id) };
    expect((await c.a.client.from("user_price_quotes").insert({ user_id: c.a.id, request_id: crypto.randomUUID(),
      request_fingerprint: "x", food_key: "name:x", name: "x", basis: "each", amount: 1, quantity: 1, unit: "each",
      currency: "USD", observed_at: new Date().toISOString(), source: "crowd" })).error).not.toBeNull();
    await c.a.client.from("user_price_quotes").update({ amount: 1 }).eq("id", bQuote);
    expect((await c.a.client.rpc("shopping_price_quote_delete", { p_user_id: c.b.id, p_id: bQuote })).error).not.toBeNull();
    expect({ a: await quotesOf(c.a.id), b: await quotesOf(c.b.id) }).toEqual(before);
  });
});

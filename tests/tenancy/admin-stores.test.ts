/**
 * Spec 3.5 canary for lib/server/stores.ts (Phase 20 2a, spec D2/D3, migration 20270112090000): the
 * service-role writes to `user_stores`, reached through `/api/shopping/stores` and its import route.
 * B's store is the canary: A's save, order edit, suggestion edit, delete and import all land on A's
 * rows only, A's read never returns it, and A's session client cannot write a store. Also proves the
 * 12-store cap holds under concurrent saves, which only a real database can show.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookieJar, createRequestClient } from "@/lib/supabase/server";
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import { adminClient as testAdmin } from "@/tests/helpers/supabase";

const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));

import { DELETE, GET, PATCH, PUT } from "@/app/api/shopping/stores/route";
import { POST as IMPORT } from "@/app/api/shopping/stores/import/route";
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
const PATH = "/api/shopping/stores";

describe.skipIf(!LOCAL)("saved stores isolation (canary)", () => {
  let admin: SupabaseClient;
  let a: Account;
  let b: Account;
  const ids: string[] = [];
  const previous = process.env.RECIPE_PLANNING_USER_IDS;

  async function createAccount(label: string): Promise<Account> {
    const email = `stores-${label}-${crypto.randomUUID()}@example.test`;
    const password = `local-${crypto.randomUUID()}-A1!`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw created.error ?? new Error("user create failed");
    ids.push(created.data.user.id);
    const client = createClient(url, anonKey, { auth: { persistSession: false } });
    const signed = await client.auth.signInWithPassword({ email, password });
    if (signed.error) throw signed.error;
    return { id: created.data.user.id, client, cookie: await cookieFor(client) };
  }

  async function rowsOf(id: string) {
    const { data, error } = await admin.from("user_stores")
      .select("place_id,name,aisle_order,suggested_order,suggested_at,rev").eq("user_id", id).order("place_id");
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
    resetRateLimits();
    const saved = await PUT(request(b, PATH, "PUT", { placeId: "canary", name: "B canary" }));
    expect(saved.status).toBe(200);
    await PATCH(request(b, PATH, "PATCH", { op: "set_order", placeId: "canary", order: ["frozen", "produce"], rev: 1 }));
    await PATCH(request(b, PATH, "PATCH", { op: "suggest", placeId: "canary", order: ["produce"] }));
    expect((await PUT(request(b, PATH, "PUT", { placeId: "b-only", name: "B only" }))).status).toBe(200);
  });

  afterAll(async () => {
    process.env.RECIPE_PLANNING_USER_IDS = previous;
    for (const id of ids) await admin.auth.admin.deleteUser(id);
  });

  it("A's save lands on A's row only, even with B's id claimed", async () => {
    const before = await rowsOf(b.id);
    resetRateLimits();
    expect((await PUT(request(a, PATH, "PUT", { placeId: "canary", name: "A's own" }))).status).toBe(200);
    expect((await PUT(request(a, PATH, "PUT", { placeId: "claim", name: "x" }, b.id))).status)
      .toBeGreaterThanOrEqual(400);
    expect(await rowsOf(b.id)).toEqual(before);
    expect((await rowsOf(a.id)).map((r) => r.place_id)).toEqual(["canary"]);
  });

  it("A cannot edit, delete or read a store only B saved", async () => {
    const before = await rowsOf(b.id);
    const suggestedAt = before.find((r) => r.place_id === "canary")?.suggested_at;
    expect(suggestedAt).toBeTruthy();
    resetRateLimits();
    // "b-only" is saved by B alone; A's own "canary" (saved by the test above) is not a target here.
    const edits = [
      { op: "set_order", placeId: "b-only", order: ["pantry"], rev: 1 },
      { op: "suggest", placeId: "b-only", order: ["pantry"] },
      { op: "dismiss_suggestion", placeId: "b-only", suggestedAt },
    ];
    for (const edit of edits) {
      const res = await PATCH(request(a, PATH, "PATCH", edit));
      expect([404, 409]).toContain(res.status);
    }
    expect((await DELETE(request(a, PATH, "DELETE", { placeId: "b-only" }))).status).toBe(200);
    const listed = await (await GET(request(a, PATH, "GET"))).json();
    expect(listed.stores.map((s: { name: string }) => s.name)).toEqual(["A's own"]);
    expect(await rowsOf(b.id)).toEqual(before);
  });

  it("A's delete of the shared id removes A's store and leaves B's", async () => {
    const before = await rowsOf(b.id);
    resetRateLimits();
    expect((await DELETE(request(a, PATH, "DELETE", { placeId: "canary" }))).status).toBe(200);
    expect(await rowsOf(a.id)).toEqual([]);
    expect(await rowsOf(b.id)).toEqual(before);
  });

  it("A's import never overwrites B's store and keeps A's own", async () => {
    const before = await rowsOf(b.id);
    resetRateLimits();
    const res = await IMPORT(request(a, `${PATH}/import`, "POST",
      { stores: [{ id: "b-only", name: "Imported" }, { id: "canary", name: "Removed" }, { id: null, name: "Legacy" }] }));
    expect(res.status).toBe(200);
    // "canary" is one A removed earlier (its tombstone), so only "b-only" comes in, as A's own row.
    expect((await rowsOf(a.id)).map((r) => [r.place_id, r.name])).toEqual([["b-only", "Imported"]]);
    expect(await rowsOf(b.id)).toEqual(before);
  });

  it("A's session client can neither write a store nor read B's", async () => {
    const before = { a: await rowsOf(a.id), b: await rowsOf(b.id) };
    const insert = await a.client.from("user_stores").insert({ user_id: a.id, place_id: "direct", name: "x" });
    expect(insert.error).not.toBeNull();
    await a.client.from("user_stores").update({ name: "hijack" }).eq("user_id", b.id);
    await a.client.from("user_stores").delete().eq("user_id", b.id);
    const read = await a.client.from("user_stores").select("place_id").eq("user_id", b.id);
    expect(read.data ?? []).toEqual([]);
    expect({ a: await rowsOf(a.id), b: await rowsOf(b.id) }).toEqual(before);
  });

  it("holds the 12-store cap when saves arrive at once", async () => {
    const c = await createAccount("c");
    process.env.RECIPE_PLANNING_USER_IDS = `${a.id},${b.id},${c.id}`;
    resetRateLimits();
    // The rate limiter allows 60 a minute, so 20 concurrent saves all reach the table.
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      PUT(request(c, PATH, "PUT", { placeId: `s${i}`, name: `Store ${i}` }))));
    const statuses = results.map((res) => res.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(12);
    expect(statuses.filter((s) => s === 409)).toHaveLength(8);
    expect(await rowsOf(c.id)).toHaveLength(12);
  });

  it("answers two saves of the same twelfth store alike, never a false limit error", async () => {
    const d = await createAccount("d");
    process.env.RECIPE_PLANNING_USER_IDS = `${a.id},${b.id},${d.id}`;
    resetRateLimits();
    for (let i = 0; i < 11; i++) expect((await PUT(request(d, PATH, "PUT", { placeId: `s${i}`, name: `S${i}` }))).status).toBe(200);
    // Many rounds: the two inserts must overlap in the database for the old trigger to refuse the loser.
    for (let round = 0; round < 6; round++) {
      const id = `twelfth-${round}`;
      const pair = await Promise.all([1, 2].map((n) =>
        PUT(request(d, PATH, "PUT", { placeId: id, name: `Twelfth ${n}` }))));
      expect(pair.map((res) => res.status)).toEqual([200, 200]);
      expect((await DELETE(request(d, PATH, "DELETE", { placeId: id }))).status).toBe(200);
    }
    expect(await rowsOf(d.id)).toHaveLength(11);
  });

  it("keeps a removed store out of a later import and continues its rev on a re-save", async () => {
    const e = await createAccount("e");
    process.env.RECIPE_PLANNING_USER_IDS = `${a.id},${b.id},${e.id}`;
    resetRateLimits();
    expect((await PUT(request(e, PATH, "PUT", { placeId: "gone", name: "Gone" }))).status).toBe(200);
    expect((await PATCH(request(e, PATH, "PATCH",
      { op: "set_order", placeId: "gone", order: ["produce"], rev: 1 }))).status).toBe(200);
    expect((await DELETE(request(e, PATH, "DELETE", { placeId: "gone" }))).status).toBe(200);
    const imported = await IMPORT(request(e, `${PATH}/import`, "POST",
      { stores: [{ id: "gone", name: "Old phone" }, { id: "kept", name: "Kept" }] }));
    expect(imported.status).toBe(200);
    expect((await rowsOf(e.id)).map((r) => r.place_id)).toEqual(["kept"]);
    expect((await PUT(request(e, PATH, "PUT", { placeId: "gone", name: "Gone again" }))).status).toBe(200);
    const again = (await rowsOf(e.id)).find((r) => r.place_id === "gone");
    expect(again?.rev).toBeGreaterThan(2);
    const stale = await PATCH(request(e, PATH, "PATCH",
      { op: "set_order", placeId: "gone", order: ["frozen"], rev: 2 }));
    expect(stale.status).toBe(409);
  });
});

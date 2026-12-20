/** Phase 2 acceptance 8 and the 4xx error table at POST /api/log/commit. [needs branch] */
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUsers, HAS_BRANCH } from "../helpers/supabase";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { TEST_PROFILE } from "../helpers/constraint-profile";
import { dropCatalogFoods, pointRequestClientAtBranch, seedCatalogFood, sessionCookieFor, uuid, type Fixture } from "./fixtures";

vi.mock("server-only", () => ({}));
const { POST } = await import("../../app/api/log/commit/route");
const run = HAS_BRANCH ? describe : describe.skip;
const post = (body: unknown, cookie?: string) => new Request("https://app.test/api/log/commit", {
  method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", ...(cookie ? { cookie, ...accountHeaderFromCookie(cookie) } : {}) },
});
run("POST /api/log/commit", () => {
  let cookie = "", admin: SupabaseClient, nextItem = 200;
  let chicken: Fixture, bread: Fixture, cheese: Fixture, apple: Fixture;
  const item = (id: number, food_ref_id: string, grams: number, extra: Record<string, unknown> = {}) =>
    ({ id: uuid(id), seq: 1, food_ref_id, qty: 1, unit: "g", grams, ...extra });
  const body = (over: Record<string, unknown> = {}, entry = uuid(11)) => ({
    entry_id: entry, eaten_at: "2026-09-18T02:30:00.000Z", tz: "America/Los_Angeles", local_date: "2026-09-17",
    slot: "meal-3", method: "search", items: [item(nextItem++, chicken.foodRefId, 140)], ...over,
  });

  beforeAll(async () => {
    pointRequestClientAtBranch();
    const { a, admin: adm } = await createTestUsers();
    admin = adm;
    expect((await admin.from("constraint_profiles").upsert(
      { user_id: a.userId, rev: 1, conditions: [], notes: null, ...TEST_PROFILE }, { onConflict: "user_id" })).error).toBeNull();
    const seed = (sourceId: string, description: string, per100g: Record<string, number | null>, allergenTags?: string[]) =>
      seedCatalogFood(admin, a.userId, { sourceId, description, per100g, allergenTags });
    chicken = await seed("commit-1", "Chicken thigh, roasted",
      { energy_kcal: 179, protein: 23.1, fat_total: 9.3, carbohydrate: 0, fiber_total: 0, iron: null });
    bread = await seed("commit-bread", "White bread",
      { energy_kcal: 265, protein: 9, fat_total: 3.2, carbohydrate: 49, fiber_total: 2.7 }, ["gluten"]);
    cheese = await seed("commit-cheese", "Cheddar cheese",
      { energy_kcal: 403, protein: 25, fat_total: 33, carbohydrate: 1.3, fiber_total: 0 }, ["dairy"]);
    apple = await seed("commit-apple", "Apple, raw",
      { energy_kcal: 52, protein: 0.3, fat_total: 0.2, carbohydrate: 14, fiber_total: 2.4 }, ["apple"]);
    cookie = await sessionCookieFor(a.client);
  });
  afterAll(async () => { await dropCatalogFoods(admin, "commit-"); });
  beforeEach(() => resetRateLimits());
  it("401s without session, creates entries, replays idempotently, and manages dish title", async () => {
    expect((await POST(post(body()))).status).toBe(401);
    const r1 = await POST(post(body({}, uuid(101)), cookie)), o1 = await r1.json();
    expect([r1.status, o1.items[0].snapshot.protein.amount, o1.items[0].snapshot.iron.amount,
      o1.totals.local_date, o1.totals.micro_coverage_pct]).toEqual([200, 32.34, null, "2026-09-17", 8]);
    expect(o1).toMatchObject({ status: "ok", entry_id: uuid(101), rev: 1 });
    expect(o1.totals.nutrients.find((n: { code: string }) => n.code === "protein"))
      .toMatchObject({ amount: 32.34, itemsWithValue: 1, itemsTotal: 1, coverage: 1 });
    const entry = uuid(113), titleOf = () => admin.from("log_entries").select("title").eq("id", entry).single();
    for (const [over, expected] of [[{ title: "Spaghetti bolognese" }, "Spaghetti bolognese"],
      [{ base_rev: 1, note: "Still good" }, "Spaghetti bolognese"], [{ base_rev: 2, title: null }, null]] as const) {
      expect((await POST(post(body(over, entry), cookie))).status).toBe(200);
      expect(await titleOf()).toMatchObject({ data: { title: expected }, error: null });
    }
    const f = await (await POST(post(body({}, uuid(102)), cookie))).json();
    const s = await (await POST(post(body({}, uuid(102)), cookie))).json();
    const p = (o: { totals: { nutrients: { code: string; amount: number }[] } }) =>
      o.totals.nutrients.find((n) => n.code === "protein")!.amount;
    expect([s.items.length, p(s)]).toEqual([1, p(f)]);
    expect(s).toMatchObject({ status: "ok", rev: f.rev, entry_id: uuid(102) });
  });
  it("enforces 409/410/413/422 error responses", async () => {
    await POST(post(body({}, uuid(103)), cookie));
    const c = await POST(post(body({ base_rev: 7, note: "should not land" }, uuid(103)), cookie));
    expect([c.status, await c.json()]).toEqual([409, expect.objectContaining({ status: "conflict", current_rev: 1,
      entity: expect.objectContaining({ id: uuid(103), note: null, items: [expect.anything()] }) })]);
    const g = await POST(post(body({ base_rev: 1 }, uuid(104)), cookie));
    expect([g.status, await g.json()]).toEqual([410, expect.objectContaining({ status: "gone" })]);
    const sr = await POST(post(body({ items: [item(22, chicken.foodRefId, 140, { food_revision_id: 999_999 })] }, uuid(105)), cookie));
    expect([sr.status, await sr.json()]).toEqual([409, expect.objectContaining(
      { status: "stale_revision", food_ref_id: chicken.foodRefId, revision_id: 999_999 })]);
    expect((await POST(post(body({ note: "x".repeat(70_000) }, uuid(109)), cookie))).status).toBe(413);
    const cases: [Record<string, unknown>, number, unknown][] = [
      [{ items: [item(23, chicken.foodRefId, -5)] }, 106, { path: "items.0.grams" }],
      [{ local_date: "2026-09-18" }, 107, { path: "local_date", message: "local_date does not match eaten_at in tz" }],
      [{ title: "x".repeat(81) }, 114, { path: "title", message: "must be 80 characters or fewer" }],
      [{ items: [item(24, uuid(999), 100)] }, 108, { path: "items.0.food_ref_id", message: "unknown food_ref_id" }],
    ];
    for (const [over, n, issue] of cases) {
      const r = await POST(post(body(over, uuid(n)), cookie));
      expect(r.status).toBe(422);
      expect((await r.json()).issues).toContainEqual(expect.objectContaining(issue));
    }
  });
  it.each([["gluten", () => bread, 110, 30, 50], ["dairy", () => cheese, 111, 31, 30], ["apple", () => apple, 112, 32, 100]] as const)(
    "records and marks a %s item", async (tag, getFood, eN, iN, grams) => {
      const entry = uuid(eN), res = await POST(post(body({ items: [item(iN, getFood().foodRefId, grams)] }, entry), cookie));
      expect([res.status, await res.json()]).toEqual([200, expect.objectContaining({ status: "ok",
        flagged: [{ path: "items.0", message: `blocked:allergen:${tag}` }] })]);
      expect((await admin.from("log_entries").select("id").eq("id", entry).maybeSingle()).data?.id).toBe(entry);
    });
});

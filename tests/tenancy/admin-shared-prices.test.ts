/** Shared prices: as long as B is alone, nothing of B's receipts reaches A, and each one's sharing is their own. How three people become a number is in `tests/migrations/shopping-shared-prices-db.test.ts`. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { LOCAL_READY, authReq, localPair, must, resetRateLimits, type LocalAccount } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { GET, PATCH, PUT } from "@/app/api/shopping/receipts/route";
import { POST } from "@/app/api/shopping/compare/route";
import type { StorePrice } from "@/lib/shopping/receipt/compare";

const line = (name: string, paid: number, size: number, unit: string) => ({ name, paid, count: 1, size, unit, weighed: false });
/** Three foods with an average, so that the store has a level. */
const LINES = [line("Whole milk", 2.9, 128, "fl_oz"), line("Large eggs", 2.5, 12, "each"), line("White rice", 1, 1, "lb")];
describe.skipIf(!LOCAL_READY)("shared price isolation (canary)", () => {
  const c = localPair("shared-prices", routeAdmin, async ({ a, b }) => {
    for (const [k, v] of Object.entries({ RECEIPT_SCAN_ENABLED: "1", SHARED_PRICES_ENABLED: "1", RECIPE_PLANNING_USER_IDS: `${a.id},${b.id}` })) vi.stubEnv(k, v);
  }, () => { vi.unstubAllEnvs(); });
  const body = (share: boolean) => ({ receiptId: crypto.randomUUID(), store: "Lowes Foods", state: "NC", date: new Date().toISOString().slice(0, 10), share, lines: LINES });
  const save = (who: LocalAccount, share: boolean) => { resetRateLimits(); return PUT(authReq(who, "/api/shopping/receipts", { method: "PUT", body: body(share) })); };
  const shareAll = (who: LocalAccount, shared: boolean) => { resetRateLimits(); return PATCH(authReq(who, "/api/shopping/receipts", { method: "PATCH", body: { shared } })); };
  const sharedOf = async (who: LocalAccount) => { resetRateLimits(); return ((await (await GET(authReq(who, "/api/shopping/receipts"))).json()) as { receipts: { shared: boolean }[] }).receipts.map((r) => r.shared); };
  const compare = async (who: LocalAccount) => {
    resetRateLimits();
    const res = await POST(authReq(who, "/api/shopping/compare", { method: "POST", body: { periodId: null, at: null, stores: ["Lowes Foods"] } }));
    expect(res.status).toBe(200); return ((await res.json()) as { stores: StorePrice[] }).stores;
  };

  it("B's receipts give B a level, and A nothing, shared or not, as long as B is alone", async () => {
    expect((await save(c.b, false)).status).toBe(201);
    expect([(await compare(c.b)).map((s) => s.from), await compare(c.a)]).toEqual([["own"], []]);
    expect((await save(c.b, true)).status).toBe(201); expect(await compare(c.a)).toEqual([]);
  });
  it("A turns only A's sharing on and off, and B's stays", async () => {
    expect((await save(c.a, false)).status).toBe(201);
    const before = (await sharedOf(c.b)).sort();
    expect([(await shareAll(c.a, true)).status, await sharedOf(c.a), (await sharedOf(c.b)).sort()]).toEqual([200, [true], before]);
    expect([(await shareAll(c.a, false)).status, await sharedOf(c.a), (await sharedOf(c.b)).sort()]).toEqual([200, [false], before]);
    expect(before).toEqual([false, true]);
  });
  it("A's own session can run neither function, and cannot mark a row as shared", async () => {
    expect((await c.a.client.rpc("shopping_shared_prices", { p_chains: ["Lowes Foods"], p_region: "NC", p_levels: {} })).error?.code).toBe("42501");
    expect((await c.a.client.rpc("shopping_receipts_share", { p_user_id: c.b.id, p_receipt_id: null, p_shared: true })).error?.code).toBe("42501");
    expect((await c.a.client.from("user_price_quotes").update({ shared: true }).eq("user_id", c.a.id)).error?.code).toBe("42501");
    expect((await must(c.admin.from("user_price_quotes").select("id").eq("user_id", c.a.id).eq("shared", true))).data).toEqual([]);
  });
});

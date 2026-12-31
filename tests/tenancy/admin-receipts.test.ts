/** Receipts: A never reads or deletes B's photo, and never sees, saves or removes B's prices. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { syntheticJpeg } from "../helpers/synthetic-images";
import { LOCAL_READY, authReq, localPair, must, resetRateLimits, type LocalAccount } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
const model = vi.hoisted(() => ({ askedFor: [] as string[] }));
const LINE = vi.hoisted(() => ({ name: "Bananas", paid: 1.1, count: 1, size: 2.5, unit: "lb", weighed: true }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
vi.mock("@/lib/ai/openrouter", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/openrouter")>()),
  generateOpenRouter: async ({ userId }: { userId: string }) => { model.askedFor = [...model.askedFor, userId]; return { kind: "receipt", store: "Aldi", state: "IL", date: null, currency: "USD", lines: [LINE] }; } }));
import { GET, POST, PUT } from "@/app/api/shopping/receipts/route";
import { DELETE } from "@/app/api/shopping/receipts/[id]/route";
import { listQuotes } from "@/lib/server/price-book";

const PATH = "/api/shopping/receipts", ENV = { RECEIPT_SCAN_ENABLED: "1", OPENROUTER_API_KEY: "test-key", OPENROUTER_ATTESTED: "1" };
describe.skipIf(!LOCAL_READY)("receipt isolation (canary)", () => {
  const c = localPair("receipts", routeAdmin, async ({ a, b }) => { for (const [k, v] of Object.entries({ ...ENV, RECIPE_PLANNING_USER_IDS: `${a.id},${b.id}` })) vi.stubEnv(k, v); }, () => { vi.unstubAllEnvs(); });
  const send = (who: LocalAccount, method: "POST" | "PUT", body: unknown) => { resetRateLimits(); return (method === "POST" ? POST : PUT)(authReq(who, PATH, { method, body })); };
  const remove = (who: LocalAccount, id: string) => DELETE(authReq(who, `${PATH}/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) });
  const save = (who: LocalAccount, receiptId: string, store = "Aldi") => send(who, "PUT", { receiptId, store, state: "IL", date: new Date().toISOString().slice(0, 10), lines: [LINE] });
  const photo = async (who: LocalAccount) => {
    const key = `${who.id}/${crypto.randomUUID()}.jpg`, up = await c.admin.storage.from("media").upload(key, new Blob([new Uint8Array(syntheticJpeg())], { type: "image/jpeg" }), { contentType: "image/jpeg" });
    if (up.error) throw new Error(up.error.message);
    await must(c.admin.from("media_objects").insert({ path: `media/${key}`, user_id: who.id, kind: "image", bytes: 100 }));
    return { key, path: `media/${key}` };
  };
  const there = async (key: string) => (await c.admin.storage.from("media").download(key)).error === null;
  const pricesOf = async (who: LocalAccount) => (await must(c.admin.from("user_price_quotes").select("receipt_id,store_name,chain,region,deleted_at").eq("user_id", who.id).order("id"))).data;
  const listed = async (who: LocalAccount) => { resetRateLimits(); return ((await (await GET(authReq(who, PATH))).json()) as { receipts: { receiptId: string; store: string }[] }).receipts.map((r) => [r.receiptId, r.store]); };

  it("A cannot read B's photo, and it stays; B's own is gone once it is read", async () => {
    const own = await photo(c.b); model.askedFor = [];
    expect((await send(c.a, "POST", { mediaPath: own.path, agreed: true })).status).toBe(403);
    expect([model.askedFor, await there(own.key)]).toEqual([[], true]);
    const read = await send(c.b, "POST", { mediaPath: own.path, agreed: true });
    expect([read.status, (await read.json()).lines.length, model.askedFor, await there(own.key)]).toEqual([200, 1, [c.b.id], false]);
    expect((await must(c.admin.from("media_objects").select("deleted_at").eq("path", own.path).single())).data!.deleted_at).not.toBeNull();
  });
  it("A's receipt lands on A only, also under B's receipt id, and A cannot remove B's", async () => {
    const id = crypto.randomUUID();
    expect((await save(c.b, id)).status).toBe(201);
    const before = await pricesOf(c.b);
    expect((await remove(c.a, id)).status).toBe(404);
    expect((await save(c.a, id, "Lidl")).status).toBe(201);
    expect([await listed(c.a), await listed(c.b)]).toEqual([[[id, "Lidl"]], [[id, "Aldi"]]]);
    expect(await listQuotes(c.b.client, c.b.id), "a receipt changes no budget").toEqual([]);
    expect((await remove(c.a, id)).status).toBe(200); expect(await listed(c.a)).toEqual([]);
    expect(await pricesOf(c.b)).toEqual(before); expect(before).toEqual([{ receipt_id: id, store_name: "Aldi", chain: "Aldi", region: "IL", deleted_at: null }]);
    expect((await c.a.client.from("user_price_quotes").select("id").eq("user_id", c.b.id)).data).toEqual([]);
  });
  it("A's own session can run neither function", async () => {
    const id = crypto.randomUUID();
    expect((await c.a.client.rpc("shopping_receipt_remove", { p_user_id: c.b.id, p_receipt_id: id })).error?.code).toBe("42501");
    expect((await c.a.client.rpc("shopping_receipt_record", { p_user_id: c.b.id, p_receipt_id: id, p_fingerprint: "f", p_store_name: "Aldi", p_chain: "Aldi", p_region: "IL", p_currency: "USD",
      p_observed_at: new Date().toISOString(), p_lines: [] })).error?.code).toBe("42501");
  });
});

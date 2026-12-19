import "./local-only";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HAS_BRANCH, HAS_DB, accountSnapshot, adminClient, authReq, pair, resetRateLimits } from "./_admin-canary-helpers";
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => undefined }));
const { POST: barcodePOST } = await import("@/app/api/foods/barcode/route");
const CANARY = `canary-${crypto.randomUUID()}`, GTIN = "4006381333931", REAL_FETCH = globalThis.fetch;
const scan = (cookie: string) => barcodePOST(authReq({ cookie }, "/api/foods/barcode",
  { body: { gtin: GTIN }, headers: { "x-real-ip": "10.0.0.5" } }));
describe.skipIf(!HAS_BRANCH || !HAS_DB)("the barcode route answers with the caller's rules only", () => {
  const c = pair({ purge: true, cookies: true, unstub: true, setup: async () => {
    vi.stubGlobal("fetch", (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("openfoodfacts.org")) {
        return new Response(JSON.stringify({ status: 1, product: { product_name: "Tenancy Oat Bar", brands: "Tenancy",
          ingredients_text: "oats, honey", allergens_tags: [], nutriments: { "energy-kcal_100g": 400, proteins_100g: 10 } } }),
        { status: 200 });
      }
      return url.includes("api.nal.usda.gov") ? new Response("{}", { status: 404 }) : REAL_FETCH(input, init);
    }) as typeof fetch);
  } });
  beforeEach(() => { resetRateLimits(); vi.stubEnv("NEXT_PUBLIC_FEATURE_SCAN", "1"); });
  it("A's scan of the product B avoids shows A's verdict, not B's", async () => {
    const forB = await scan(c.bCookie); expect(forB.status).toBe(200);
    const bMatch = ((await forB.json()) as { match: { foodRefId: string } }).match;
    expect((await adminClient().from("constraint_profiles").delete().eq("user_id", c.b.id)).error).toBeNull();
    expect((await adminClient().from("constraint_profiles").insert(
      { user_id: c.b.id, notes: CANARY, avoid_food_ref_ids: [bMatch.foodRefId] })).error).toBeNull();
    expect(((await (await scan(c.bCookie)).json()) as { match: { policy: { verdict: string } } }).match.policy.verdict)
      .toBe("blocked");
    const before = accountSnapshot(c.b.id), forA = await scan(c.aCookie); expect(forA.status).toBe(200);
    const aText = await forA.text();
    const aMatch = (JSON.parse(aText) as { match: { foodRefId: string; policy: { verdict: string } } }).match;
    expect(aMatch.foodRefId).toBe(bMatch.foodRefId); expect(aMatch.policy.verdict).not.toBe("blocked");
    expect(aText).not.toContain(CANARY); expect(accountSnapshot(c.b.id)).toEqual(before);
  });
});

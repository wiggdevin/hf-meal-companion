/** Spec 3.5 canary: `/api/foods/facets/warm` answers and rate-limits only for its caller. */
import "./local-only";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HAS_BRANCH, HAS_DB, authReq, pair, resetRateLimits } from "./_admin-canary-helpers";
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => undefined }));
const { POST: warmPOST } = await import("@/app/api/foods/facets/warm/route");
const PATH = "/api/foods/facets/warm";
const req = (cookie: string, claimedId?: string) => authReq({ cookie }, PATH, { method: "POST", claimedId });
describe.skipIf(!HAS_BRANCH || !HAS_DB)("the Eats facet warm route answers only for its caller", () => {
  const c = pair({ purge: true, cookies: true, unstub: true }); beforeEach(() => resetRateLimits());
  it("answers 202 with an empty body under the caller's own account", async () => {
    const res = await warmPOST(req(c.aCookie)); expect([res.status, await res.text()]).toEqual([202, ""]);
  });
  it("401s with no session, and 409s on a mismatched x-smc-account header", async () => {
    expect((await warmPOST(new Request(`https://app.test${PATH}`, { method: "POST" }))).status).toBe(401);
    expect((await warmPOST(req(c.aCookie, c.b.id))).status).toBe(409);
  });
  it("rate-limits each caller on their own budget: A's cap never spends B's", async () => {
    for (let i = 0; i < 6; i += 1) expect((await warmPOST(req(c.aCookie))).status).toBe(202);
    expect([(await warmPOST(req(c.aCookie))).status, (await warmPOST(req(c.bCookie))).status]).toEqual([429, 202]);
  });
});

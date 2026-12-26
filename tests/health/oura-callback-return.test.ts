import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { chainOf, dbOk, getReq, ORIGIN } from "./_oura_harness";

const completeOura = vi.fn(async () => ({ sourceId: "source-a" }));
vi.mock("@/lib/server/oura", () => ({ completeOura: (...a: unknown[]) => completeOura(...(a as [])), pullTwoDays: vi.fn() }));
let session: string | null = "user-a";
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => ({ auth: { getClaims: async () => ({ data: session ? { claims: { sub: session } } : null, error: null }) } }) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ from: () => chainOf(() => dbOk(null)) }) }));

const { GET } = await import("@/app/api/health/oura/callback/route");
const enc = (target: string) => `nonce.${Buffer.from(target).toString("base64url")}`;
beforeEach(() => { session = "user-a"; resetRateLimits(); completeOura.mockClear(); vi.stubEnv("HEALTH_INGEST_ENABLED", "1"); });
describe("Oura callback return", () => {
  it.each([
    [`state=${enc("/body?tab=sleep")}&code=ok`, "/body?tab=sleep&oura=connected", 1],
    [`state=${enc("/body?tab=sleep")}&error=access_denied`, "/body?tab=sleep&oura=error&reason=denied", 0],
    [`state=${enc("/train?tab=sleep&oura=error&reason=denied")}&code=ok`, "/train?tab=sleep&oura=connected", 1],
    [`state=${enc("https://evil.test/")}&error=access_denied`, "/settings?oura=error&reason=denied", 0],
    [`error=1&state=${enc("/.//evil.example/p")}`, "/settings?oura=error&reason=denied", 0],
  ])("redirects %s to %s", async (query, expected, calls) => {
    expect((await GET(getReq(`/api/health/oura/callback?${query}`))).headers.get("location")).toBe(`${ORIGIN}${expected}`);
    expect(completeOura).toHaveBeenCalledTimes(calls);
    if (calls) expect(completeOura).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ code: "ok", userId: "user-a" }));
  });
  it("asks for a sign-in when there is no session, and leaves the state unused", async () => {
    session = null;
    expect((await GET(getReq(`/api/health/oura/callback?state=${enc("/body")}&code=ok`))).headers.get("location")).toBe(`${ORIGIN}/body?oura=error&reason=signed_out`);
    expect(completeOura).not.toHaveBeenCalled();
  });
});

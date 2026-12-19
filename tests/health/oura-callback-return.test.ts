import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { chainOf, dbOk, getReq, ORIGIN } from "./_oura_harness";

const completeOura = vi.fn(async () => ({ sourceId: "source-a", userId: "user-a" }));
vi.mock("@/lib/server/oura", () => ({ completeOura: (...a: unknown[]) => completeOura(...(a as [])), pullTwoDays: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ from: () => chainOf(() => dbOk(null)) }) }));

const { GET } = await import("@/app/api/health/oura/callback/route");
const enc = (target: string) => `nonce.${Buffer.from(target).toString("base64url")}`;
beforeEach(() => { resetRateLimits(); completeOura.mockClear(); vi.stubEnv("HEALTH_INGEST_ENABLED", "1"); });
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
  });
});

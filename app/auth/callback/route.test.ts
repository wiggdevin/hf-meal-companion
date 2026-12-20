import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestClient, recordCookies } from "@/lib/supabase/server";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { GET } from "./route";
vi.mock("@/lib/supabase/server", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase/server")>()), createRequestClient: vi.fn(),
}));
const mockCreate = vi.mocked(createRequestClient);
let lastReq: Request | null = null;
const clientThat = (result: { error: { message: string } | null }, onExchange?: (r: Request) => void) => ({
  auth: { exchangeCodeForSession: vi.fn(async () => { onExchange?.(lastReq!); return result; }) },
}) as never;
const call = (url: string, headers?: HeadersInit) => GET((lastReq = new Request(url, headers ? { headers } : undefined)));
const expectRedir = (res: Response, p: string) => expect([res.status, res.headers.get("location")]).toEqual([302, `https://app.test${p}`]);
describe("GET /auth/callback", () => {
  beforeEach(() => { mockCreate.mockReset(); resetRateLimits(); });
  it("302s to same-origin next with session cookies", async () => {
    mockCreate.mockImplementation(() =>
      clientThat({ error: null }, (r) => recordCookies(r, [{ name: "sb-auth", value: "tok", options: { path: "/" } }])));
    const res = await call("https://app.test/auth/callback?code=abc&next=/week");
    expectRedir(res, "/week"); expect(res.headers.get("set-cookie")).toBe("sb-auth=tok; Path=/");
  });
  // UI audit §9: failures redirect to /sign-in?error=*, never raw JSON.
  it.each([
    ["missing code", "", () => undefined, "/sign-in?error=missing_code"],
    ["off-origin next", "?code=abc&next=//evil.test/x", () => mockCreate.mockReturnValue(clientThat({ error: null })), "/"],
    ["exchange error", "?code=abc&next=/week",
      () => mockCreate.mockReturnValue(clientThat({ error: { message: "expired" } })), "/sign-in?error=exchange_failed"],
    ["exchange rejects", "?code=abc&next=/week",
      () => mockCreate.mockReturnValue({ auth: { exchangeCodeForSession: vi.fn().mockRejectedValue(new Error("down")) } } as never),
      "/sign-in?error=service_unavailable"],
    ["createRequestClient throws", "?code=abc&next=/week",
      () => mockCreate.mockImplementation(() => { throw new Error("missing env"); }), "/sign-in?error=service_unavailable"],
  ])("redirects %s", async (_l, q, setup, p) => { setup(); expectRedir(await call(`https://app.test/auth/callback${q}`), p); });
  it("keeps missing-IP calls separate and rate-limits repeated IP calls", async () => {
    for (let i = 0; i < 25; i += 1) expectRedir(await call("https://app.test/auth/callback"), "/sign-in?error=missing_code");
    mockCreate.mockReturnValue(clientThat({ error: null })); const h = { "x-real-ip": "203.0.113.5" };
    for (let i = 0; i < 20; i += 1) await call("https://app.test/auth/callback?code=abc&next=/week", h);
    expectRedir(await call("https://app.test/auth/callback?code=abc&next=/week", h), "/sign-in?error=rate_limited");
  });
});

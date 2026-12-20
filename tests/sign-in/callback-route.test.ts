import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { CALLBACK_ERRORS } from "@/app/auth/callback/errors";

const [limit, exchange] = [vi.fn(async (..._a: unknown[]) => {}), vi.fn(async (_c: string) => ({ error: null as unknown }))];
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: (...a: unknown[]) => limit(...a) }));
vi.mock("@/lib/supabase/server", () => ({
  createRequestClient: () => ({ auth: { exchangeCodeForSession: exchange } }),
  applyCookies: (_req: Request, res: Response) => res,
}));
const { GET } = await import("@/app/auth/callback/route");

const land = async (q: string) => {
  const res = await GET(new Request(`https://app.example.com/auth/callback${q}`));
  return { status: res.status, location: res.headers.get("location") };
};
const err = (loc: string | null) => (loc === null ? null : new URL(loc).searchParams.get("error"));

describe("auth callback", () => {
  beforeEach(() => {
    limit.mockReset().mockResolvedValue(undefined);
    exchange.mockReset().mockResolvedValue({ error: null });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it.each([
    ["", () => {}, "missing_code"],
    ["?code=abc", () => exchange.mockResolvedValueOnce({ error: { message: "expired" } }), "exchange_failed"],
    ["?code=abc", () => limit.mockRejectedValueOnce(new HttpError(429, "rate_limited")), "rate_limited"],
    ["?code=abc", () => limit.mockRejectedValueOnce(new HttpError(503, "rate_limit_unavailable")), "service_unavailable"],
    ["?code=abc", () => exchange.mockRejectedValueOnce(new TypeError("fetch failed")), "service_unavailable"],
  ])("redirects %s -> %s", async (query, arrange, want) => {
    arrange();
    const res = await land(query);
    expect([res.status, err(res.location)]).toEqual([302, want]);
    expect(Object.keys(CALLBACK_ERRORS)).toContain(want);
  });

  it("maps unexpected throws to a known code and preserves same-origin next query/fragment", async () => {
    limit.mockRejectedValueOnce(new Error("boom"));
    expect(Object.keys(CALLBACK_ERRORS)).toContain(err((await land("?code=a")).location));
    const next = async (to: string) => (await land(`?code=abc&next=${encodeURIComponent(to)}`)).location;
    expect(await next("/foods?from=plan#shopping")).toBe("https://app.example.com/foods?from=plan#shopping");
    expect(await next("//evil.example#shopping")).toBe("https://app.example.com/");
    expect((await land("?code=abc&next=/foods")).location).toBe("https://app.example.com/foods");
  });
});

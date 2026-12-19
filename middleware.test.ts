import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import middleware, { config } from "./middleware";
vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn() }));
const mockCreate = vi.mocked(createServerClient), SUB = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const clientWith = (sub: string | null) =>
  ({ auth: { getClaims: vi.fn().mockResolvedValue({ data: sub ? { claims: { sub } } : null, error: null }) } }) as never;
const run = (url: string) => middleware(new NextRequest(new Request(url))), matcher = new RegExp(`^${config.matcher[0]}$`);
describe("matcher", () => {
  it.each(["/", "/week", "/foods", "/settings", "/sign-in"])("matches %s", (p) => expect(matcher.test(p)).toBe(true));
  it.each(["/api/mcp", "/api/sync", "/api/health", "/auth/callback", "/_next/static/chunk.js",
    "/manifest.webmanifest", "/ground-v1.mp4", "/favicon.ico"])("skips %s", (p) => expect(matcher.test(p)).toBe(false));
});
describe("middleware", () => {
  beforeEach(() => {
    mockCreate.mockReset(); vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  });
  afterEach(() => vi.unstubAllEnvs());
  it("serves /sign-in and unconfigured env without creating a client", async () => {
    expect((await run("https://app.test/sign-in?next=%2F")).headers.get("location")).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    expect((await run("https://app.test/week")).status).toBe(200); expect(mockCreate).not.toHaveBeenCalled();
  });
  it("redirects signed-out and getClaims-error requests to /sign-in", async () => {
    mockCreate.mockReturnValueOnce(clientWith(null));
    const out = await run("https://app.test/week?d=2026-09-10");
    expect([out.status, out.headers.get("location")]).toEqual([307, "https://app.test/sign-in?next=%2Fweek%3Fd%3D2026-09-10"]);
    mockCreate.mockReturnValueOnce({ auth: { getClaims: vi.fn().mockRejectedValue(new Error("down")) } } as never);
    const err = await run("https://app.test/week");
    expect([err.status, err.headers.get("location")]).toEqual([307, "https://app.test/sign-in?next=%2Fweek"]);
  });
  it("passes signed-in requests with secure Lax cookies and forwards refreshed cookies", async () => {
    const cache = "private, no-cache, no-store, must-revalidate, max-age=0";
    mockCreate.mockImplementation((_url, _key, options) => {
      options.cookies.setAll?.([{ name: "sb-refreshed", value: "new-token", options: { path: "/" } }], { "cache-control": cache });
      return clientWith(SUB) as never;
    });
    const res = await run("https://app.test/week");
    expect([res.status, res.headers.get("location")]).toEqual([200, null]);
    expect([res.cookies.get("sb-refreshed")?.value, res.headers.get("cache-control")]).toEqual(["new-token", cache]);
    expect(mockCreate).toHaveBeenCalledWith(expect.any(String), expect.any(String),
      expect.objectContaining({ cookieOptions: { secure: true, sameSite: "lax" } }));
  });
});

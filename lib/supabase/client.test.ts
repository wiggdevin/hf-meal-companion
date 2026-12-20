import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBrowserClient, createServerClient } from "@supabase/ssr";
import { browserClient, callbackRedirectUrl, safePath } from "./client";
import { applyCookies, cookieJar, createRequestClient, parseCookieHeader, recordCookies, serializeCookie } from "./server";

vi.mock("@supabase/ssr", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@supabase/ssr")>();
  return {
    ...actual,
    createBrowserClient: vi.fn(actual.createBrowserClient),
    createServerClient: vi.fn(actual.createServerClient),
  };
});
describe("supabase client & server", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  });
  afterEach(() => vi.unstubAllEnvs());
  it("browserClient marks session cookie Secure and SameSite=Lax", () => {
    browserClient();
    expect(vi.mocked(createBrowserClient).mock.calls.at(-1)?.[2]?.cookieOptions).toMatchObject({ secure: true, sameSite: "lax" });
  });
  it.each([
    ["carries in-app next", "/week", "https://app.test/auth/callback?next=%2Fweek"],
    ["drops off-origin next", "//evil.test", "https://app.test/auth/callback?next=%2F"],
  ])("callbackRedirectUrl: %s", (_n, next, want) => expect(callbackRedirectUrl("https://app.test", next)).toBe(want));
  it.each([
    ["keeps in-app paths", [["/foods", "/foods"], ["/settings?tab=body", "/settings?tab=body"]]],
    ["refuses off-origin values", [[null, "/"], ["", "/"], ["https://evil.com", "/"], ["//evil.com", "/"], ["/\\evil.com", "/"]]],
    ["refuses stripped control chars", [["/\t/evil.com", "/"], ["/\n/evil.com", "/"], ["/\r/evil.com", "/"]]],
  ])("safePath: %s", (_n, pairs) => pairs.forEach(([i, want]) => expect(safePath(i)).toBe(want)));
  it.each([
    ["splits and decodes", "sb-x=1; sb-y=two%20three", [{ name: "sb-x", value: "1" }, { name: "sb-y", value: "two three" }]],
    ["empty for null header", null, []],
    ["keeps raw value on bad encoding", "sb-x=%", [{ name: "sb-x", value: "%" }]],
  ])("parseCookieHeader: %s", (_n, header, want) => expect(parseCookieHeader(header)).toEqual(want));
  it("serializeCookie writes Set-Cookie options", () => {
    expect(serializeCookie({
      name: "sb-auth", value: "a b", options: { path: "/", httpOnly: true, secure: true, sameSite: "lax", maxAge: 3600 },
    })).toBe("sb-auth=a%20b; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax");
    expect(serializeCookie({ name: "a", value: "b" })).toBe("a=b; Path=/");
  });
  it("cookie jar copies cookies onto response, nothing when empty", () => {
    const req = new Request("https://app.test/");
    expect(cookieJar(req)).toEqual([]);
    expect(applyCookies(req, new Response(null, { status: 200 })).headers.get("set-cookie")).toBeNull();
    recordCookies(req, [{ name: "sb-auth", value: "tok", options: { path: "/" } }]);
    expect(applyCookies(req, new Response(null, { status: 302 })).headers.get("set-cookie")).toBe("sb-auth=tok; Path=/");
  });
  it("cookie jar copies no-cache headers alongside cookie write", () => {
    const req = new Request("https://app.test/");
    const cc = "private, no-cache, no-store, must-revalidate, max-age=0";
    recordCookies(req, [{ name: "sb-auth", value: "tok", options: { path: "/" } }], { "Cache-Control": cc, Pragma: "no-cache" });
    const res = applyCookies(req, new Response(null, { status: 302 }));
    expect([res.headers.get("cache-control"), res.headers.get("pragma")]).toEqual([cc, "no-cache"]);
  });
  it("createRequestClient returns a distinct client per request", () => {
    const a = createRequestClient(new Request("https://app.test/a"));
    const b = createRequestClient(new Request("https://app.test/b"));
    expect(a).not.toBe(b);
    expect(a.auth).not.toBe(b.auth);
  });
  it("createRequestClient requires publishable key", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    expect(() => createRequestClient(new Request("https://app.test/"))).toThrow(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  });
  it("createRequestClient marks session cookie Secure and SameSite=Lax", () => {
    createRequestClient(new Request("https://app.test/"));
    expect(vi.mocked(createServerClient).mock.calls.at(-1)?.[2]?.cookieOptions).toMatchObject({ secure: true, sameSite: "lax" });
  });
});

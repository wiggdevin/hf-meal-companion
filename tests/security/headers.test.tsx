/** Audit 2026-10-08 §5 / A2: next.config security headers, nonce CSP middleware, and public /privacy page. */
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ sub: undefined as string | undefined, calls: 0 }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_u: string, _k: string, opts: {
    cookies: { setAll: (c: { name: string; value: string; options: object }[], h: Record<string, string>) => void };
  }) => ({ auth: { getClaims: async () => {
    auth.calls += 1;
    opts.cookies.setAll([{ name: "sb-session", value: "fresh", options: { path: "/" } }], {});
    return { data: auth.sub ? { claims: { sub: auth.sub } } : null };
  } } }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/privacy", useRouter: () => ({}) }));

import middleware from "@/middleware";
import PrivacyPage from "@/app/privacy/page";
import { PROCESSORS } from "@/components/settings/ProcessorsSection";
import { CSP_ENFORCE, NONCE_HEADER, PAGE_CSP_HEADER, SECURITY_HEADERS, makeNonce, pagePolicy } from "@/lib/security-headers";

const header = (key: string) => SECURITY_HEADERS.find((r) => r.key === key)?.value;
const directives = (p: string) => new Map(p.split("; ").map((d) => { const [n, ...v] = d.split(" "); return [n, v]; }));
const stubSupa = () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "pk");
};
afterEach(() => { auth.sub = undefined; auth.calls = 0; vi.unstubAllEnvs(); });

describe("security headers, middleware CSP, and public /privacy", () => {
  it("applies reviewed global headers and builds strict report-only nonce CSP", async () => {
    const { default: config } = await import("../../next.config");
    const all = (await config.headers?.()) ?? [];
    const everywhere = all.find((r) => r.source === "/:path*");
    expect(everywhere?.headers).toEqual(SECURITY_HEADERS);
    const keys = new Set(SECURITY_HEADERS.map((r) => r.key.toLowerCase()));
    for (const r of all.filter((x) => x !== everywhere)) for (const h of r.headers) expect(keys.has(h.key.toLowerCase())).toBe(false);
    expect([header("X-Content-Type-Options"), header("Referrer-Policy"), header("X-Frame-Options"), header("Content-Security-Policy")])
      .toEqual(["nosniff", "strict-origin-when-cross-origin", "DENY", "frame-ancestors 'none'"]);
    expect(header("Strict-Transport-Security")).toBe("max-age=63072000; includeSubDomains");
    expect(header("Strict-Transport-Security")).not.toMatch(/preload/);
    expect(header("Content-Security-Policy")).not.toMatch(/script-src|default-src/);
    const perm = header("Permissions-Policy") ?? "";
    for (const cap of ["camera=(self)", "microphone=(self)", "geolocation=(self)"]) expect(perm).toContain(cap);
    expect(perm).not.toMatch(/\*/);

    expect([CSP_ENFORCE, PAGE_CSP_HEADER]).toEqual([false, "Content-Security-Policy-Report-Only"]);
    const prod = directives(pagePolicy("abc"));
    expect(prod.get("script-src")).toEqual(["'self'", "'nonce-abc'", "'strict-dynamic'", "'wasm-unsafe-eval'"]);
    expect([prod.get("object-src"), prod.get("base-uri"), prod.get("frame-ancestors")]).toEqual([["'none'"], ["'self'"], ["'none'"]]);
    expect(pagePolicy("abc", { dev: true })).toContain("'unsafe-eval'");
    const supa = directives(pagePolicy("n", { supabaseUrl: "https://abc.supabase.co/" }));
    expect(supa.get("connect-src")).toEqual(["'self'", "https://abc.supabase.co", "wss://abc.supabase.co"]);
    expect(supa.get("img-src")).toEqual(["'self'", "blob:", "data:", "https://abc.supabase.co", "https://tile.openstreetmap.org", "https://cdn.shopify.com"]);
    expect(directives(pagePolicy("n")).get("img-src")).toEqual(["'self'", "blob:", "data:", "https://tile.openstreetmap.org", "https://cdn.shopify.com"]);
    for (const vals of supa.values()) expect(vals).not.toContain("*");
    expect(directives(pagePolicy("n", { supabaseUrl: "not a url" })).get("connect-src")).toEqual(["'self'"]);
    const nonce = makeNonce(); expect(atob(nonce)).toHaveLength(16); expect(makeNonce()).not.toBe(nonce);
  });

  it("propagates CSP/nonce through middleware, refreshes sessions, and serves /privacy without auth", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    for (const p of ["/sign-in", "/"]) {
      const res = await middleware(new NextRequest(`https://example.test${p}`));
      const policy = res.headers.get(PAGE_CSP_HEADER) ?? "", nonce = policy.match(/'nonce-([^']+)'/)?.[1];
      expect(nonce).toBeTruthy();
      expect(res.headers.get(`x-middleware-request-${PAGE_CSP_HEADER.toLowerCase()}`)).toBe(policy);
      expect(res.headers.get(`x-middleware-request-${NONCE_HEADER}`)).toBe(nonce);
    }
    stubSupa();
    const priv = await middleware(new NextRequest("https://example.test/privacy"));
    expect([priv.headers.get("location"), auth.calls]).toEqual([null, 0]);
    expect(priv.headers.get(PAGE_CSP_HEADER)).toMatch(/'nonce-/);
    const signIn = await middleware(new NextRequest("https://example.test/sign-in?next=%2F"));
    expect(signIn.headers.get("location")).toBeNull(); expect(signIn.headers.get(PAGE_CSP_HEADER)).toMatch(/'nonce-/);
    for (const p of ["/privacy/extra", "/privacyx", "/settings", "/foods"]) {
      expect(new URL((await middleware(new NextRequest(`https://example.test${p}`))).headers.get("location") ?? "").pathname).toBe("/sign-in");
    }
    auth.sub = "user-1";
    const ok = await middleware(new NextRequest("https://example.test/foods"));
    const policy = ok.headers.get(PAGE_CSP_HEADER) ?? "";
    expect(ok.headers.get("location")).toBeNull();
    expect(policy).toContain("connect-src 'self' https://abc.supabase.co wss://abc.supabase.co");
    expect(ok.headers.get(`x-middleware-request-${PAGE_CSP_HEADER.toLowerCase()}`)).toBe(policy);
    expect(ok.headers.get("x-middleware-request-cookie")).toContain("sb-session=fresh");
    expect(ok.cookies.get("sb-session")?.value).toBe("fresh");
  });

  it("renders truthful /privacy copy, all processors, and gates deletion notice on ACCOUNT_DELETION_ENABLED", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);
    for (const s of ["Test version", "Send feedback", "Download your data", "can include health details you wrote",
      "The check can miss some questions", ...PROCESSORS.map((p) => p.name.replace(/&/g, "&amp;"))]) expect(html).toContain(s);
    expect(html).not.toMatch(/GDPR|HIPAA|compliant|certified/i);
    expect(html).not.toMatch(/never attached/); expect(html).not.toContain("They are not sent to an AI model");
    vi.stubEnv("ACCOUNT_DELETION_ENABLED", "1");
    const on = renderToStaticMarkup(<PrivacyPage />);
    expect(on).toContain("Delete account removes your account"); expect(on).toContain("can stay in them after you delete");
    expect(on).not.toContain("age out");
    vi.stubEnv("ACCOUNT_DELETION_ENABLED", "");
    expect(renderToStaticMarkup(<PrivacyPage />)).toContain("Self-serve deletion is not switched on");
  });
});

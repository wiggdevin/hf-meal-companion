import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { callbackErrorText } from "@/app/auth/callback/errors";

const auth = { signInWithOAuth: vi.fn(), setSession: vi.fn(), exchangeCodeForSession: vi.fn() };
vi.mock("@/lib/supabase/server", async (load) => {
  const real = await load<typeof import("@/lib/supabase/server")>();
  const set = (req: Request, name: string, value: string) => real.recordCookies(req, [{ name, value, options: { path: "/" } }]);
  return { ...real, createRequestClient: vi.fn((req: Request) => ({ auth: {
    signInWithOAuth: async (a: unknown) => {
      const r = await auth.signInWithOAuth(a);
      if (!r.error && r.data?.url) set(req, "sb-test-auth-token-code-verifier", "verifier-cookie"); return r;
    },
    setSession: async (a: unknown) => {
      const r = await auth.setSession(a); if (!r.error) set(req, "sb-test-auth-token", "session-cookie"); return r;
    },
    exchangeCodeForSession: (code: string) => auth.exchangeCodeForSession(code),
  } })) };
});
const { createRequestClient } = await import("@/lib/supabase/server");
const { SIGN_IN_LIMIT } = await import("@/lib/server/sign-in");
const [{ GET: googleStart }, { POST: pkceExchange }, { GET: authCallback }] = [
  await import("@/app/api/auth/google/route"), await import("@/app/api/auth/exchange/route"), await import("@/app/auth/callback/route")];
const [CHALLENGE, VERIFIER] = ["a".repeat(43), "b".repeat(43)];
const [SB_URL, SB_KEY] = ["https://project-ref.supabase.co", "sb_publishable_test_key"];
const [origUrl, origKey] = [process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY];
const [NATIVE_START, NATIVE_CB, AUTH_URL, CODE] = [`/api/auth/google?native=1&code_challenge=${CHALLENGE}`,
  "mealcompanion://auth/callback", `${SB_URL}/auth/v1/authorize`, { code: "abc", codeVerifier: VERIFIER }];
const getReq = (path: string, ip?: string) => new Request(`https://app.test${path}`, ip ? { headers: { "x-real-ip": ip } } : undefined);
const [start, cb] = [(p: string, ip: string) => googleStart(getReq(p, ip)), (p: string, ip?: string) => authCallback(getReq(p, ip))];
const ex = (body: unknown, ip: string, ct = "application/json") => pkceExchange(new Request("https://app.test/api/auth/exchange", {
  method: "POST", headers: { "content-type": ct, "x-real-ip": ip }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const tokRes = (body: unknown, status = 200) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const expectRedir = (res: Response, loc: string, noStore = true) => {
  expect([res.status, res.headers.get("location")]).toEqual([302, loc]);
  if (noStore) expect(res.headers.get("cache-control")).toBe("no-store");
};
const mockOAuthOk = (url = `${AUTH_URL}?provider=google`) => auth.signInWithOAuth.mockResolvedValue({ data: { url }, error: null });
beforeEach(() => {
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: SB_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: SB_KEY });
  setRateLimitStore(null); resetRateLimits(); vi.mocked(createRequestClient).mockClear(); Object.values(auth).forEach((f) => f.mockReset());
});
afterEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = origUrl; process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = origKey; vi.restoreAllMocks();
});
it.each([["/api/auth/google?next=%2Ftoday", "198.51.100.1", "next=%2Ftoday", true],
  ["/api/auth/google?next=//evil.test/phish", "198.51.100.2", "next=%2F", false]])(
  "GET /api/auth/google web start %s sanitizes next and sets PKCE cookie", async (path, ip, query, checkCookie) => {
    const [url, res] = [`${AUTH_URL}?provider=google&state=abc`,
      (mockOAuthOk(`${AUTH_URL}?provider=google&state=abc`), await start(path, ip))];
    if (checkCookie) {
      expectRedir(res, url); expect(res.headers.get("set-cookie")).toContain("sb-test-auth-token-code-verifier=verifier-cookie");
    }
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google", options: { redirectTo: `https://app.test/auth/callback?${query}`, skipBrowserRedirect: true } });
  });
it("GET /api/auth/google native start redirects directly to authorize with S256 PKCE and no prompt", async () => {
  const res = await start(NATIVE_START, "198.51.100.4"); const target = new URL(res.headers.get("location")!);
  expect([res.status, res.headers.get("cache-control"), target.origin + target.pathname, Object.fromEntries(target.searchParams),
    target.searchParams.has("prompt"), vi.mocked(createRequestClient).mock.calls.length]).toEqual([302, "no-store", AUTH_URL,
    { provider: "google", redirect_to: "https://app.test/auth/callback?native=1", code_challenge: CHALLENGE,
      code_challenge_method: "s256" }, false, 0]);
});
it.each<[string, string, string, () => void]>([
  ["/api/auth/google", "198.51.100.3", "https://app.test/sign-in?error=oauth_unavailable",
    () => auth.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: { message: "provider disabled" } })],
  ["/api/auth/google?native=1&code_challenge=", "198.51.100.5", `${NATIVE_CB}?error=invalid_request`, () => {}],
  ["/api/auth/google?native=1&code_challenge=too-short", "198.51.100.5", `${NATIVE_CB}?error=invalid_request`, () => {}],
  [`/api/auth/google?native=1&code_challenge=${encodeURIComponent(`${"a".repeat(42)}!`)}`, "198.51.100.5",
    `${NATIVE_CB}?error=invalid_request`, () => {}],
  [NATIVE_START, "198.51.100.6", `${NATIVE_CB}?error=service_unavailable`, () => { delete process.env.NEXT_PUBLIC_SUPABASE_URL; }],
  [NATIVE_START, "198.51.100.8", `${NATIVE_CB}?error=service_unavailable`, () => {
    setRateLimitStore({ hit: async () => { throw new Error("limiter down"); } });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  }],
])("GET /api/auth/google maps failure on %s to %s", async (p, ip, loc, arrange) => { arrange(); expectRedir(await start(p, ip), loc); });
it("GET /api/auth/google enforces 2x SIGN_IN_LIMIT for web and native", async () => {
  mockOAuthOk();
  for (let i = 0; i < SIGN_IN_LIMIT * 2; i += 1) {
    const r = await start("/api/auth/google", "198.51.100.7");
    expect([r.status, r.headers.get("location")?.includes("/auth/v1/authorize")]).toEqual([302, true]);
  }
  expectRedir(await start("/api/auth/google", "198.51.100.7"), "https://app.test/sign-in?error=rate_limited");
  expectRedir(await start(NATIVE_START, "198.51.100.7"), `${NATIVE_CB}?error=rate_limited`);
  expect(auth.signInWithOAuth).toHaveBeenCalledTimes(SIGN_IN_LIMIT * 2);
});
it.each([["user-from-session", "user-from-session", "203.0.113.1"], [null, "user-from-token", "203.0.113.2"]])(
  "POST /api/auth/exchange sets session and resolves userId (%s -> %s)", async (sessionUser, expectedId, ip) => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      tokRes({ access_token: "at-123", refresh_token: "rt-456", user: { id: "user-from-token" } }));
    auth.setSession.mockResolvedValue({ data: { user: sessionUser ? { id: sessionUser } : null }, error: null });
    const res = await ex({ code: "auth-code-1", codeVerifier: VERIFIER }, ip);
    expect([res.status, await res.json(), res.headers.get("set-cookie")?.includes("sb-test-auth-token=session-cookie"),
      res.headers.get("cache-control")]).toEqual([200, { ok: true, userId: expectedId }, true, "no-store"]);
    const [url, init] = fetchMock.mock.calls[0];
    expect([String(url), init?.method, init?.headers, JSON.parse(String(init?.body))]).toEqual([
      `${SB_URL}/auth/v1/token?grant_type=pkce`, "POST", { "content-type": "application/json", apikey: SB_KEY },
      { auth_code: "auth-code-1", code_verifier: VERIFIER }]);
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: "at-123", refresh_token: "rt-456" });
  });
it("POST /api/auth/exchange rejects non-JSON (415) and invalid bodies (400) before fetch", async () => {
  const fetchMock = vi.spyOn(globalThis, "fetch"); expect((await ex(CODE, "203.0.113.3", "text/plain")).status).toBe(415);
  for (const body of [{ ...CODE, code: "" }, { ...CODE, codeVerifier: "short" }, { ...CODE, extra: true }]) {
    const res = await ex(body, "203.0.113.4"); expect([res.status, (await res.json()).error]).toEqual([400, "bad_request"]);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});
it.each<[string, () => Response | Promise<never>, number, string, string]>([
  ["network", () => Promise.reject(new TypeError("network down")), 502, "auth_unavailable", "203.0.113.5"],
  ["5xx", () => new Response("upstream error", { status: 503 }), 502, "auth_unavailable", "203.0.113.5"],
  ["429", () => new Response("slow down", { status: 429 }), 429, "auth_rate_limited", "203.0.113.6"],
  ["400", () => tokRes({ error: "invalid_grant" }, 400), 400, "exchange_failed", "203.0.113.6"],
  ["missing tokens", () => tokRes({ access_token: "only-one" }), 400, "exchange_failed", "203.0.113.6"],
])("POST /api/auth/exchange maps token endpoint %s to %d %s", async (_l, reply, status, error, ip) => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(globalThis, "fetch").mockImplementationOnce(() => Promise.resolve(reply()));
  const res = await ex(CODE, ip); expect([res.status, (await res.json()).error]).toEqual([status, error]);
});
it("POST /api/auth/exchange enforces IP rate limiting", async () => {
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    tokRes({ access_token: "at", refresh_token: "rt", user: { id: "u1" } }));
  auth.setSession.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
  for (let i = 0; i < SIGN_IN_LIMIT; i += 1) expect((await ex(CODE, "203.0.113.7")).status).toBe(200);
  const blocked = await ex(CODE, "203.0.113.7");
  expect([blocked.status, (await blocked.json()).error, fetchMock.mock.calls.length]).toEqual([429, "rate_limited", SIGN_IN_LIMIT]);
});
it("GET /auth/callback handles native handoff, error mapping, rate limiting, and CALLBACK_ERRORS copy", async () => {
  expectRedir(await cb("/auth/callback?native=1&code=pkce-code-123"), `${NATIVE_CB}?code=pkce-code-123`);
  expect([auth.exchangeCodeForSession, createRequestClient].every((fn) => !vi.mocked(fn).mock.calls.length)).toBe(true);
  for (const [path, loc, noStore] of [["/auth/callback?native=1&error=access_denied", `${NATIVE_CB}?error=oauth_denied`, true],
    ["/auth/callback?native=1&error=server_error", `${NATIVE_CB}?error=oauth_unavailable`, false],
    ["/auth/callback?native=1", `${NATIVE_CB}?error=missing_code`, false],
    ["/auth/callback?error=access_denied", "https://app.test/sign-in?error=oauth_denied", false],
    ["/auth/callback?error=temporarily_unavailable", "https://app.test/sign-in?error=oauth_unavailable", false]] as const) {
    expectRedir(await cb(path), loc, noStore);
  }
  for (let i = 0; i < 20; i += 1) await cb("/auth/callback?native=1&code=c", "192.0.2.50");
  expectRedir(await cb("/auth/callback?native=1&code=c", "192.0.2.50"), `${NATIVE_CB}?error=rate_limited`);
  const [ok, denied] = [callbackErrorText("oauth_unavailable"), callbackErrorText("oauth_denied")];
  expect([ok, denied])
    .toEqual(["Google sign-in is not available right now. Use email or password instead.", "Google sign-in was cancelled."]);
});

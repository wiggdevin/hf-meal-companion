import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { callbackErrorText } from "@/app/auth/callback/errors";

const auth = {
  signInWithOAuth: vi.fn(),
  setSession: vi.fn(),
  exchangeCodeForSession: vi.fn(),
};

vi.mock("@/lib/supabase/server", async (load) => {
  const real = await load<typeof import("@/lib/supabase/server")>();
  return {
    ...real,
    createRequestClient: vi.fn((req: Request) => ({
      auth: {
        signInWithOAuth: async (args: unknown) => {
          const result = await auth.signInWithOAuth(args);
          if (!result.error && result.data?.url) {
            real.recordCookies(req, [
              { name: "sb-test-auth-token-code-verifier", value: "verifier-cookie", options: { path: "/" } },
            ]);
          }
          return result;
        },
        setSession: async (args: unknown) => {
          const result = await auth.setSession(args);
          if (!result.error) {
            real.recordCookies(req, [
              { name: "sb-test-auth-token", value: "session-cookie", options: { path: "/" } },
            ]);
          }
          return result;
        },
        exchangeCodeForSession: (code: string) => auth.exchangeCodeForSession(code),
      },
    })),
  };
});

const { createRequestClient } = await import("@/lib/supabase/server");
const { SIGN_IN_LIMIT } = await import("@/lib/server/sign-in");
const { GET: googleStartRoute } = await import("@/app/api/auth/google/route");
const { POST: pkceExchangeRoute } = await import("@/app/api/auth/exchange/route");
const { GET: authCallbackRoute } = await import("@/app/auth/callback/route");

const VALID_CHALLENGE = "a".repeat(43);
const VALID_VERIFIER = "b".repeat(43);
const SUPABASE_URL = "https://project-ref.supabase.co";
const SUPABASE_KEY = "sb_publishable_test_key";

const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const originalSupabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

function jsonPost(path: string, body: unknown, opts: { ip?: string; contentType?: string } = {}): Request {
  const headers: Record<string, string> = { "content-type": opts.contentType ?? "application/json" };
  if (opts.ip) headers["x-real-ip"] = opts.ip;
  return new Request(`https://app.test${path}`, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("Google OAuth start (GET /api/auth/google)", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = SUPABASE_KEY;
    setRateLimitStore(null);
    resetRateLimits();
    vi.mocked(createRequestClient).mockClear();
    auth.signInWithOAuth.mockReset();
    auth.setSession.mockReset();
    auth.exchangeCodeForSession.mockReset();
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = originalSupabaseKey;
    vi.restoreAllMocks();
  });

  it("starts web Google OAuth, applies PKCE cookies, and sets no-store", async () => {
    auth.signInWithOAuth.mockResolvedValue({
      data: { url: `${SUPABASE_URL}/auth/v1/authorize?provider=google&state=abc` },
      error: null,
    });

    const res = await googleStartRoute(
      new Request("https://app.test/api/auth/google?next=%2Ftoday", { headers: { "x-real-ip": "198.51.100.1" } }),
    );

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${SUPABASE_URL}/auth/v1/authorize?provider=google&state=abc`);
    expect(res.headers.get("set-cookie")).toContain("sb-test-auth-token-code-verifier=verifier-cookie");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: "https://app.test/auth/callback?next=%2Ftoday",
        skipBrowserRedirect: true,
      },
    });
  });

  it("sanitizes off-origin next paths in web Google OAuth", async () => {
    auth.signInWithOAuth.mockResolvedValue({
      data: { url: `${SUPABASE_URL}/auth/v1/authorize?provider=google` },
      error: null,
    });

    await googleStartRoute(
      new Request("https://app.test/api/auth/google?next=//evil.test/phish", { headers: { "x-real-ip": "198.51.100.2" } }),
    );

    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: "https://app.test/auth/callback?next=%2F",
        skipBrowserRedirect: true,
      },
    });
  });

  it("redirects web callers to /sign-in?error=oauth_unavailable when Supabase returns an error or no URL", async () => {
    auth.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: { message: "provider disabled" } });

    const res = await googleStartRoute(
      new Request("https://app.test/api/auth/google", { headers: { "x-real-ip": "198.51.100.3" } }),
    );

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://app.test/sign-in?error=oauth_unavailable");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("redirects native callers directly to Supabase authorize with S256 PKCE challenge and omits prompt", async () => {
    const res = await googleStartRoute(
      new Request(`https://app.test/api/auth/google?native=1&code_challenge=${VALID_CHALLENGE}`, {
        headers: { "x-real-ip": "198.51.100.4" },
      }),
    );

    expect(res.status).toBe(302);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const target = new URL(res.headers.get("location")!);
    expect(target.origin).toBe(SUPABASE_URL);
    expect(target.pathname).toBe("/auth/v1/authorize");
    expect(target.searchParams.get("provider")).toBe("google");
    expect(target.searchParams.get("redirect_to")).toBe("https://app.test/auth/callback?native=1");
    expect(target.searchParams.get("code_challenge")).toBe(VALID_CHALLENGE);
    expect(target.searchParams.get("code_challenge_method")).toBe("s256");
    expect(target.searchParams.has("prompt")).toBe(false);
    expect(createRequestClient).not.toHaveBeenCalled();
  });

  it("rejects native requests with missing or invalid code_challenge", async () => {
    for (const bad of ["", "too-short", `${"a".repeat(42)}!`]) {
      const res = await googleStartRoute(
        new Request(`https://app.test/api/auth/google?native=1&code_challenge=${encodeURIComponent(bad)}`, {
          headers: { "x-real-ip": "198.51.100.5" },
        }),
      );
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("mealcompanion://auth/callback?error=invalid_request");
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("redirects native requests to service_unavailable when NEXT_PUBLIC_SUPABASE_URL is missing", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    const res = await googleStartRoute(
      new Request(`https://app.test/api/auth/google?native=1&code_challenge=${VALID_CHALLENGE}`, {
        headers: { "x-real-ip": "198.51.100.6" },
      }),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("mealcompanion://auth/callback?error=service_unavailable");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("enforces the oauth rate limit (2x SIGN_IN_LIMIT) for both web and native", async () => {
    auth.signInWithOAuth.mockResolvedValue({
      data: { url: `${SUPABASE_URL}/auth/v1/authorize?provider=google` },
      error: null,
    });

    for (let i = 0; i < SIGN_IN_LIMIT * 2; i += 1) {
      const res = await googleStartRoute(
        new Request("https://app.test/api/auth/google", { headers: { "x-real-ip": "198.51.100.7" } }),
      );
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toContain("/auth/v1/authorize");
    }

    const webLimited = await googleStartRoute(
      new Request("https://app.test/api/auth/google", { headers: { "x-real-ip": "198.51.100.7" } }),
    );
    expect(webLimited.status).toBe(302);
    expect(webLimited.headers.get("location")).toBe("https://app.test/sign-in?error=rate_limited");
    expect(webLimited.headers.get("cache-control")).toBe("no-store");

    const nativeLimited = await googleStartRoute(
      new Request(`https://app.test/api/auth/google?native=1&code_challenge=${VALID_CHALLENGE}`, {
        headers: { "x-real-ip": "198.51.100.7" },
      }),
    );
    expect(nativeLimited.status).toBe(302);
    expect(nativeLimited.headers.get("location")).toBe("mealcompanion://auth/callback?error=rate_limited");
    expect(nativeLimited.headers.get("cache-control")).toBe("no-store");
    expect(auth.signInWithOAuth).toHaveBeenCalledTimes(SIGN_IN_LIMIT * 2);
  });

  it("fails closed to service_unavailable if the limiter store throws", async () => {
    setRateLimitStore({ hit: async () => { throw new Error("limiter down"); } });
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = await googleStartRoute(
      new Request(`https://app.test/api/auth/google?native=1&code_challenge=${VALID_CHALLENGE}`, {
        headers: { "x-real-ip": "198.51.100.8" },
      }),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("mealcompanion://auth/callback?error=service_unavailable");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("Native PKCE exchange (POST /api/auth/exchange)", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = SUPABASE_KEY;
    setRateLimitStore(null);
    resetRateLimits();
    vi.mocked(createRequestClient).mockClear();
    auth.setSession.mockReset();
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = originalSupabaseKey;
    vi.restoreAllMocks();
  });

  it("exchanges the PKCE code, calls setSession, sets cookies, and returns ok + userId", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({
        access_token: "at-123",
        refresh_token: "rt-456",
        user: { id: "user-from-token" },
      }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    auth.setSession.mockResolvedValue({ data: { user: { id: "user-from-session" } }, error: null });

    const res = await pkceExchangeRoute(
      jsonPost("/api/auth/exchange", { code: "auth-code-1", codeVerifier: VALID_VERIFIER }, { ip: "203.0.113.1" }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, userId: "user-from-session" });
    expect(res.headers.get("set-cookie")).toContain("sb-test-auth-token=session-cookie");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(String(calledUrl)).toBe(`${SUPABASE_URL}/auth/v1/token?grant_type=pkce`);
    expect(calledInit?.method).toBe("POST");
    expect(calledInit?.headers).toEqual({ "content-type": "application/json", apikey: SUPABASE_KEY });
    expect(JSON.parse(String(calledInit?.body))).toEqual({
      auth_code: "auth-code-1",
      code_verifier: VALID_VERIFIER,
    });
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: "at-123", refresh_token: "rt-456" });
  });

  it("falls back to token payload user.id when setSession returns no user object", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({
        access_token: "at-123",
        refresh_token: "rt-456",
        user: { id: "user-from-token" },
      }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    auth.setSession.mockResolvedValue({ data: { user: null }, error: null });

    const res = await pkceExchangeRoute(
      jsonPost("/api/auth/exchange", { code: "auth-code-1", codeVerifier: VALID_VERIFIER }, { ip: "203.0.113.2" }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, userId: "user-from-token" });
  });

  it("rejects non-JSON requests with 415", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const res = await pkceExchangeRoute(
      jsonPost("/api/auth/exchange", { code: "abc", codeVerifier: VALID_VERIFIER }, {
        ip: "203.0.113.3",
        contentType: "text/plain",
      }),
    );
    expect(res.status).toBe(415);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects invalid body shapes or unexpected keys with 400", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    for (const body of [
      { code: "", codeVerifier: VALID_VERIFIER },
      { code: "abc", codeVerifier: "short" },
      { code: "abc", codeVerifier: VALID_VERIFIER, extra: true },
    ]) {
      const res = await pkceExchangeRoute(jsonPost("/api/auth/exchange", body, { ip: "203.0.113.4" }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("bad_request");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps token endpoint 5xx and network failures to 502 auth_unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("network down"));

    const netRes = await pkceExchangeRoute(
      jsonPost("/api/auth/exchange", { code: "abc", codeVerifier: VALID_VERIFIER }, { ip: "203.0.113.5" }),
    );
    expect(netRes.status).toBe(502);
    expect((await netRes.json()).error).toBe("auth_unavailable");

    fetchMock.mockResolvedValueOnce(new Response("upstream error", { status: 503 }));
    const fiveXxRes = await pkceExchangeRoute(
      jsonPost("/api/auth/exchange", { code: "abc", codeVerifier: VALID_VERIFIER }, { ip: "203.0.113.5" }),
    );
    expect(fiveXxRes.status).toBe(502);
    expect((await fiveXxRes.json()).error).toBe("auth_unavailable");
  });

  it("maps token endpoint 429 to 429 auth_rate_limited and 4xx / missing tokens to 400 exchange_failed", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");

    fetchMock.mockResolvedValueOnce(new Response("slow down", { status: 429 }));
    const limitedRes = await pkceExchangeRoute(
      jsonPost("/api/auth/exchange", { code: "abc", codeVerifier: VALID_VERIFIER }, { ip: "203.0.113.6" }),
    );
    expect(limitedRes.status).toBe(429);
    expect((await limitedRes.json()).error).toBe("auth_rate_limited");

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }));
    const badCodeRes = await pkceExchangeRoute(
      jsonPost("/api/auth/exchange", { code: "abc", codeVerifier: VALID_VERIFIER }, { ip: "203.0.113.6" }),
    );
    expect(badCodeRes.status).toBe(400);
    expect((await badCodeRes.json()).error).toBe("exchange_failed");

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "only-one" }), { status: 200 }));
    const incompleteRes = await pkceExchangeRoute(
      jsonPost("/api/auth/exchange", { code: "abc", codeVerifier: VALID_VERIFIER }, { ip: "203.0.113.6" }),
    );
    expect(incompleteRes.status).toBe(400);
    expect((await incompleteRes.json()).error).toBe("exchange_failed");
  });

  it("enforces IP rate limiting on /api/auth/exchange", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ access_token: "at", refresh_token: "rt", user: { id: "u1" } }), { status: 200 }),
    );
    auth.setSession.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });

    for (let i = 0; i < SIGN_IN_LIMIT; i += 1) {
      const res = await pkceExchangeRoute(
        jsonPost("/api/auth/exchange", { code: "abc", codeVerifier: VALID_VERIFIER }, { ip: "203.0.113.7" }),
      );
      expect(res.status).toBe(200);
    }

    const blocked = await pkceExchangeRoute(
      jsonPost("/api/auth/exchange", { code: "abc", codeVerifier: VALID_VERIFIER }, { ip: "203.0.113.7" }),
    );
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error).toBe("rate_limited");
    expect(fetchMock).toHaveBeenCalledTimes(SIGN_IN_LIMIT);
  });
});

describe("Auth callback OAuth & native handoff (GET /auth/callback)", () => {
  beforeEach(() => {
    setRateLimitStore(null);
    resetRateLimits();
    vi.mocked(createRequestClient).mockClear();
    auth.exchangeCodeForSession.mockReset();
  });

  it("redirects native callback with code directly to mealcompanion:// without calling exchangeCodeForSession", async () => {
    const res = await authCallbackRoute(
      new Request("https://app.test/auth/callback?native=1&code=pkce-code-123"),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("mealcompanion://auth/callback?code=pkce-code-123");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(createRequestClient).not.toHaveBeenCalled();
  });

  it("maps native callback errors and missing code to mealcompanion://auth/callback?error=...", async () => {
    const denied = await authCallbackRoute(new Request("https://app.test/auth/callback?native=1&error=access_denied"));
    expect(denied.status).toBe(302);
    expect(denied.headers.get("location")).toBe("mealcompanion://auth/callback?error=oauth_denied");
    expect(denied.headers.get("cache-control")).toBe("no-store");

    const otherErr = await authCallbackRoute(new Request("https://app.test/auth/callback?native=1&error=server_error"));
    expect(otherErr.status).toBe(302);
    expect(otherErr.headers.get("location")).toBe("mealcompanion://auth/callback?error=oauth_unavailable");

    const noCode = await authCallbackRoute(new Request("https://app.test/auth/callback?native=1"));
    expect(noCode.status).toBe(302);
    expect(noCode.headers.get("location")).toBe("mealcompanion://auth/callback?error=missing_code");
  });

  it("redirects native callback to mealcompanion://auth/callback?error=rate_limited once limited", async () => {
    for (let i = 0; i < 20; i += 1) {
      await authCallbackRoute(
        new Request("https://app.test/auth/callback?native=1&code=c", { headers: { "x-real-ip": "192.0.2.50" } }),
      );
    }
    const limited = await authCallbackRoute(
      new Request("https://app.test/auth/callback?native=1&code=c", { headers: { "x-real-ip": "192.0.2.50" } }),
    );
    expect(limited.status).toBe(302);
    expect(limited.headers.get("location")).toBe("mealcompanion://auth/callback?error=rate_limited");
    expect(limited.headers.get("cache-control")).toBe("no-store");
  });

  it("maps web OAuth provider errors to /sign-in?error=oauth_denied or oauth_unavailable", async () => {
    const denied = await authCallbackRoute(new Request("https://app.test/auth/callback?error=access_denied"));
    expect(denied.status).toBe(302);
    expect(denied.headers.get("location")).toBe("https://app.test/sign-in?error=oauth_denied");

    const unavailable = await authCallbackRoute(new Request("https://app.test/auth/callback?error=temporarily_unavailable"));
    expect(unavailable.status).toBe(302);
    expect(unavailable.headers.get("location")).toBe("https://app.test/sign-in?error=oauth_unavailable");
  });

  it("exposes copy for oauth_unavailable and oauth_denied in CALLBACK_ERRORS", () => {
    expect(callbackErrorText("oauth_unavailable")).toBe(
      "Google sign-in is not available right now. Use email or password instead.",
    );
    expect(callbackErrorText("oauth_denied")).toBe("Google sign-in was cancelled.");
  });
});

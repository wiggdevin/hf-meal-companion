/** W052 (B103): IP-keyed server limiter before Supabase Auth in lib/server/sign-in.ts. */
import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { expectJson, jsonReq } from "./_helpers";

type AuthError = { message: string; status?: number } | null;
const auth = {
  signInWithOtp: vi.fn(async (_a: unknown) => ({ error: null as AuthError })),
  verifyOtp: vi.fn(async (_a: unknown) => ({ error: null as AuthError })),
  signInWithPassword: vi.fn(async (_a: unknown) => ({ error: null as AuthError })),
};
vi.mock("@/lib/supabase/server", async (load) => {
  const real = await load<typeof import("@/lib/supabase/server")>();
  return { ...real, createRequestClient: (r: Request) => {
    real.recordCookies(r, [{ name: "sb-test-auth-token", value: "session", options: { path: "/" } }]);
    return { auth };
  } };
});
const { handleOtp, handlePassword, handleVerify, otpFailure, signInLimitKey, SIGN_IN_LIMIT } = await import("@/lib/server/sign-in");
const { POST: otpRoute } = await import("@/app/api/auth/otp/route");
const { POST: verifyRoute } = await import("@/app/api/auth/verify/route");
const { POST: passwordRoute } = await import("@/app/api/auth/password/route");

type Opts = { ip?: string; type?: string; xff?: string };
type H = (r: Request) => Promise<Response>;
const req = (p: string, body: unknown, o: Opts = {}) => jsonReq(`https://app.example.com${p}`, body, {
  headers: { ...(o.type ? { "content-type": o.type } : {}), ...(o.ip ? { "x-real-ip": o.ip } : {}),
    ...(o.xff ? { "x-forwarded-for": o.xff } : {}) },
});
const call = (h: H, b: unknown, ip: string, o: Omit<Opts, "ip"> = {}) => h(req("/x", b, { ip, ...o }));
const st = async (h: H, b: unknown, ip: string, o: Omit<Opts, "ip"> = {}) => (await call(h, b, ip, o)).status;
const otpBody = { email: "owner@example.com", create: false, next: "/today" };
const verifyBody = { email: "owner@example.com", code: "12345678" };
const passwordBody = { email: "owner@example.com", password: "correct horse" };
const handlers = [
  ["otp", handleOtp, otpBody, auth.signInWithOtp], ["verify", handleVerify, verifyBody, auth.verifyOtp],
  ["password", handlePassword, passwordBody, auth.signInWithPassword],
] as const;
beforeEach(() => {
  setRateLimitStore(null); resetRateLimits();
  for (const fn of Object.values(auth)) fn.mockReset().mockResolvedValue({ error: null });
});

describe("IP-keyed sign-in limiter and routes", () => {
  it.each(handlers)("%s: the 11th call answers 429 and never reaches Supabase", async (_n, handle, body, fn) => {
    for (let i = 0; i < SIGN_IN_LIMIT; i += 1) expect(await st(handle, body, "203.0.113.7")).toBe(200);
    const res = await call(handle, body, "203.0.113.7");
    expect([(await expectJson(res, 429)).error, Number(res.headers.get("retry-after")) > 0]).toEqual(["rate_limited", true]);
    expect(fn).toHaveBeenCalledTimes(SIGN_IN_LIMIT);
  });
  it("keys by x-real-ip only, separates actions, counts malformed bodies, and fails closed 503", async () => {
    for (let i = 0; i < SIGN_IN_LIMIT; i += 1) await call(handlePassword, passwordBody, "198.51.100.1");
    expect(await st(handlePassword, passwordBody, "198.51.100.1", { xff: "192.0.2.99" })).toBe(429);
    expect(await st(handlePassword, passwordBody, "198.51.100.2")).toBe(200);
    const key = signInLimitKey("password", req("/x", passwordBody, { ip: "203.0.113.7" }));
    expect([key, key.includes("owner@example.com")]).toEqual(["auth:password:203.0.113.7", false]);
    auth.verifyOtp.mockResolvedValue({ error: { message: "Token has expired or is invalid" } });
    for (let i = 0; i <= SIGN_IN_LIMIT; i += 1) await call(handleVerify, verifyBody, "203.0.113.8");
    expect([await st(handleVerify, verifyBody, "203.0.113.8"), await st(handlePassword, passwordBody, "203.0.113.8")])
      .toEqual([429, 200]);
    for (let i = 0; i < SIGN_IN_LIMIT; i += 1) expect(await st(handleOtp, "not json", "203.0.113.9")).toBe(400);
    expect(await st(handleOtp, otpBody, "203.0.113.9")).toBe(429);
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
    setRateLimitStore({ hit: async () => { throw new Error("db down"); } });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    auth.signInWithPassword.mockClear();
    const down = await call(handlePassword, passwordBody, "203.0.113.10");
    expect([(await expectJson(down, 503)).error, down.headers.get("retry-after")]).toEqual(["rate_limit_unavailable", "5"]);
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });
  it("wires routes, sets cookie + no-store, refuses non-JSON 415, hides creds, and maps 502s", async () => {
    const routes = [otpRoute(req("/api/auth/otp", otpBody, { ip: "192.0.2.1" })),
      verifyRoute(req("/api/auth/verify", verifyBody, { ip: "192.0.2.1" })),
      passwordRoute(req("/api/auth/password", passwordBody, { ip: "192.0.2.1" }))];
    expect((await Promise.all(routes)).map((r) => r.status)).toEqual([200, 200, 200]);
    const ok = await call(handlePassword, passwordBody, "192.0.2.2");
    expect([ok.headers.get("set-cookie")?.includes("sb-test-auth-token=session"), ok.headers.get("cache-control")])
      .toEqual([true, "no-store"]);
    expect(await st(handlePassword, passwordBody, "192.0.2.3", { type: "text/plain" })).toBe(415);
    expect(auth.signInWithPassword).toHaveBeenCalledTimes(2);
    auth.signInWithOtp.mockClear();
    await call(handleOtp, { ...otpBody, next: "//evil.example" }, "192.0.2.4");
    await call(handleOtp, { ...otpBody, create: true }, "192.0.2.4");
    const [first, second] = auth.signInWithOtp.mock.calls.map(
      (c) => (c[0] as { options: { emailRedirectTo: string; shouldCreateUser: boolean } }).options);
    expect(first).toEqual({ emailRedirectTo: "https://app.example.com/auth/callback?next=%2F", shouldCreateUser: false });
    expect(second).toEqual({ emailRedirectTo: "https://app.example.com/auth/callback?next=%2Ftoday", shouldCreateUser: true });
    auth.signInWithPassword.mockResolvedValue({ error: { message: "Invalid login credentials", status: 400 } });
    const bad = await call(handlePassword, passwordBody, "192.0.2.5");
    const text = await bad.text();
    expect([bad.status, text.includes("invalid_credentials"), text.includes("correct horse"), bad.headers.get("set-cookie")])
      .toEqual([401, true, false, null]);
    auth.verifyOtp.mockResolvedValue({ error: { message: "Token has expired or is invalid", status: 403 } });
    expect((await expectJson(await call(handleVerify, verifyBody, "192.0.2.5"), 400)).error).toBe("invalid_code");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [, h, b, fn] of handlers) {
      fn.mockResolvedValue({ error: new AuthRetryableFetchError("fetch failed", 0) });
      expect((await expectJson(await call(h, b, "192.0.2.7"), 502)).error).toBe("auth_unavailable");
    }
    auth.signInWithPassword.mockResolvedValue({ error: { message: "Database error", status: 500 } });
    auth.verifyOtp.mockResolvedValue({ error: { message: "Database error", status: 500 } });
    expect([await st(handlePassword, passwordBody, "192.0.2.8"), await st(handleVerify, verifyBody, "192.0.2.8")]).toEqual([502, 502]);
    auth.signInWithPassword.mockRejectedValue(new TypeError("fetch failed"));
    expect((await expectJson(await call(handlePassword, passwordBody, "192.0.2.6"), 502)).error).toBe("auth_unavailable");
  });
  it.each([
    [false, { message: "Signups not allowed for otp", status: 422 }, null],
    [false, { message: "For security purposes, you can only request this after 40 seconds.", status: 429 }, "send_failed"],
    [false, { message: "Error sending magic link email", status: 500 }, "send_failed"],
    [true, { message: "email rate limit exceeded", status: 429 }, "auth_rate_limited"],
    [true, { message: "Signups not allowed for otp", status: 422 }, "send_failed"],
  ])("otpFailure create=%s status=%d -> %s", (create, err, expected) => expect(otpFailure(create, err)).toBe(expected));
});

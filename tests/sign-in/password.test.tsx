import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { resetAttemptLimits } from "@/app/sign-in/attempt-limit";
import { verifyOtpCode, type OtpAuth } from "@/app/sign-in/otp";
import { signInWithPassword, type PasswordAuth } from "@/app/sign-in/password";
import { CALLBACK_ERRORS } from "@/app/auth/callback/errors";
import { signInAuth } from "@/lib/sign-in-client";
import SignInPage from "@/app/sign-in/page";
import { PasswordSignInForm } from "@/components/PasswordSignInForm";

const total = vi.fn((_w: unknown) => 0 as number | null);
vi.mock("next/navigation", () => ({ useRouter: vi.fn(() => ({ replace: vi.fn() })) }));
vi.mock("@/lib/device/forget", () => ({ pendingWork: async () => ({}), pendingTotal: (w: unknown) => total(w) }));
const { signOutNotice } = await import("@/lib/device/sign-out");

const otp = (code: string | null): OtpAuth & { calls: number } => {
  const a = { calls: 0, async verifyOtp() { a.calls += 1; return { error: code === null ? null : { code } }; } };
  return a;
};
const pwAuth = (code: string | null): PasswordAuth & { calls: unknown[] } => {
  const calls: unknown[] = [];
  return { calls, async signInWithPassword(c) { calls.push(c); return { error: code === null ? null : { code } }; } };
};
const fetchAns = (status: number, body: unknown) =>
  vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as unknown as typeof fetch;
const renderSearch = (search: string) => {
  const prev = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { location: { search } };
  try { return renderToStaticMarkup(<SignInPage />); } finally { (globalThis as { window?: unknown }).window = prev; }
};
const OFFLINE = "Could not reach the sign-in service. Check your connection and try again.";
const WAIT = "Too many tries. Wait a few minutes, then try again.";

describe("attempt floor and signInWithPassword (W052)", () => {
  beforeEach(resetAttemptLimits);

  it("counts judged attempts only, locks after 5 wrong tries, and ignores unreached/thrown calls", async () => {
    for (const code of ["offline", "auth_unavailable", "rate_limited", "auth_rate_limited"]) {
      resetAttemptLimits(); const a = otp(code);
      for (let i = 0; i < 10; i += 1) await verifyOtpCode(a, "p@example.com", "12345678");
      expect([a.calls, await verifyOtpCode(otp("invalid_code"), "p@example.com", "1")])
        .toEqual([10, "That code did not work. Check it and try again."]);
    }
    resetAttemptLimits(); const badOtp = otp("invalid_code");
    for (let i = 0; i < 5; i += 1) await verifyOtpCode(badOtp, "p@example.com", "1");
    expect(await verifyOtpCode(badOtp, "p@example.com", "1")).toMatch(/too many attempts/i);
    expect(badOtp.calls).toBe(5);
    for (const code of ["offline", "failed", "rate_limited"]) {
      resetAttemptLimits(); const a = pwAuth(code);
      for (let i = 0; i < 10; i += 1) await signInWithPassword(a, "p@example.com", "pw");
      expect(a.calls).toHaveLength(10);
    }
    resetAttemptLimits();
    const throws: PasswordAuth = { async signInWithPassword() { throw new TypeError("Failed to fetch"); } };
    for (let i = 0; i < 10; i += 1) await signInWithPassword(throws, "p@example.com", "pw");
    expect([await signInWithPassword(throws, "p@example.com", "pw"),
      await signInWithPassword(pwAuth("invalid_credentials"), "p@example.com", "pw")])
      .toEqual([OFFLINE, "That email and password did not match."]);
  });

  it("trims email, rejects blanks, hides raw reason, locks after 5 tries, and maps error codes", async () => {
    const [ok, blank, bad] = [pwAuth(null), pwAuth(null), pwAuth("invalid_credentials")];
    expect([await signInWithPassword(ok, "  devs@example.com ", "secret"), ok.calls])
      .toEqual([null, [{ email: "devs@example.com", password: "secret" }]]);
    for (const [e, p] of [["", "secret"], ["devs@example.com", ""], ["devs@example.com", "   "]]) {
      expect(await signInWithPassword(blank, e, p)).toBe("Enter your email and password.");
    }
    const msg = await signInWithPassword(bad, "devs@example.com", "wrong");
    expect([blank.calls, msg, msg?.includes("Invalid")]).toEqual([[], "That email and password did not match.", false]);
    for (let i = 0; i < 4; i += 1) await signInWithPassword(bad, "devs@example.com", "wrong");
    expect(await signInWithPassword(bad, "devs@example.com", "wrong")).toMatch(/too many attempts/i);
    expect(bad.calls).toHaveLength(5);
    for (const [code, want] of [["rate_limited", WAIT], ["auth_rate_limited", WAIT],
      ["rate_limit_unavailable", OFFLINE], ["auth_unavailable", OFFLINE], ["failed", OFFLINE],
      ["internal", OFFLINE], ["offline", OFFLINE]] as const) {
      resetAttemptLimits(); expect(await signInWithPassword(pwAuth(code), "devs@example.com", "secret")).toBe(want);
    }
  });
});

describe("SSR forms, ?error= param, signInAuth, and signOutNotice", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("renders autocomplete tokens, mode toggles, and every callback error line", () => {
    const form = renderToStaticMarkup(
      <PasswordSignInForm email="devs@example.com" setEmail={() => {}} onSignedIn={() => {}} onUseLink={() => {}} />,
    );
    for (const re of [/<input[^>]*id="email"[^>]*autocomplete="username"/i,
      /<input[^>]*id="password"[^>]*type="password"/, /<input[^>]*id="password"[^>]*autocomplete="current-password"/i]) {
      expect(form).toMatch(re);
    }
    for (const s of ['for="email"', 'for="password"', 'value="devs@example.com"', "Back to the email link", ">Sign in<"]) {
      expect(form).toContain(s);
    }
    const page = renderToStaticMarkup(<SignInPage />);
    expect([form.includes('role="alert"'), page.includes("Send me a sign-in link"),
      page.includes("Use a password instead"), page.includes('type="password"')]).toEqual([false, true, true, false]);
    for (const code of Object.keys(CALLBACK_ERRORS)) expect(renderSearch(`?error=${code}`)).toContain('role="alert"');
    const failed = renderSearch("?error=exchange_failed");
    expect([failed.includes("That link didn&#x27;t work"), failed.includes("use the code from the email"),
      renderSearch("?error=rate_limited").includes("Wait a minute"),
      renderSearch("?error=toString").includes('role="alert"'),
      renderSearch("").includes("That link didn&#x27;t work")]).toEqual([true, true, true, false, false]);
  });

  it("posts JSON in signInAuth, maps error/non-JSON/offline, and pluralizes signOutNotice", async () => {
    const fetchMock = fetchAns(200, { ok: true }); vi.stubGlobal("fetch", fetchMock);
    const auth = signInAuth();
    expect([await auth.signInWithOtp({ email: "a@example.com", create: false, next: "/" }),
      await auth.verifyOtp({ email: "a@example.com", token: "12345678", type: "email" }),
      await auth.signInWithPassword({ email: "a@example.com", password: "pw" })])
      .toEqual([{ error: null }, { error: null }, { error: null }]);
    const calls = (fetchMock as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls;
    expect([calls.map((c) => c[0]), JSON.parse(calls[1][1].body as string)])
      .toEqual([["/api/auth/otp", "/api/auth/verify", "/api/auth/password"], { email: "a@example.com", code: "12345678" }]);
    for (const [, init] of calls) {
      expect([init.method, (init.headers as Record<string, string>)["content-type"]]).toEqual(["POST", "application/json"]);
    }
    vi.stubGlobal("fetch", fetchAns(429, { error: "rate_limited", message: "Too many requests." }));
    expect(await auth.signInWithPassword({ email: "a@example.com", password: "pw" })).toEqual({ error: { code: "rate_limited" } });
    vi.stubGlobal("fetch", fetchAns(502, "<html>bad gateway</html>"));
    expect(await auth.verifyOtp({ email: "a@example.com", token: "1", type: "email" })).toEqual({ error: { code: "failed" } });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect(await auth.signInWithOtp({ email: "a@example.com", create: true, next: "/" })).toEqual({ error: { code: "offline" } });
    total.mockReturnValueOnce(1).mockReturnValueOnce(3).mockReturnValueOnce(0);
    expect([await signOutNotice("u"), (await signOutNotice("u"))?.startsWith("3 changes are not synced yet."),
      await signOutNotice("u")]).toEqual([
      "1 change is not synced yet. It stays on this phone and sends when you sign in again.", true, null]);
  });
});

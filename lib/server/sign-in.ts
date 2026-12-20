// IP-keyed auth handlers (never email-keyed, so callers cannot lock out other accounts).
// JSON-only prevents cross-site form login CSRF; no credentials or emails are logged.
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { jsonError, readJson, safeNextPath } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { applyCookies, createRequestClient } from "@/lib/supabase/server";

export const SIGN_IN_LIMIT = 10;
const SIGN_IN_WINDOW_SECONDS = 600;
const MAX_BYTES = 4_096;
const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;
const NATIVE_CALLBACK = "mealcompanion://auth/callback";

type SignInAction = "otp" | "verify" | "password" | "oauth" | "exchange";
type AuthError = { message: string; status?: number; name?: string } | null;

export const signInLimitKey = (action: SignInAction, req: Request): string => `auth:${action}:${requestIp(req)}`;

const email = z.string().trim().min(3).max(320).email();
const OtpBody = z.object({ email, create: z.boolean(), next: z.string().max(2_048).optional() }).strict();
const VerifyBody = z.object({ email, code: z.string().regex(/^\d{6,10}$/) }).strict();
const PasswordBody = z.object({ email, password: z.string().min(1).max(1_024) }).strict();
const ExchangeBody = z.object({ code: z.string().min(1).max(2_048), codeVerifier: z.string().regex(/^[A-Za-z0-9_.-]{43,128}$/) }).strict();

const authUnavailable = (cause?: unknown) => new HttpError(502, "auth_unavailable", "The sign-in service did not answer.", cause ? { cause } : undefined);
const exchangeFailed = () => new HttpError(400, "exchange_failed", "That sign-in could not be completed.");
const rateLimited = (msg = "Wait, then try again.") => new HttpError(429, "auth_rate_limited", msg);
const noStore = (res: Response): Response => (res.headers.set("cache-control", "no-store"), res);
const redirect = (to: URL | string): Response => noStore(new Response(null, { status: 302, headers: { location: to.toString() } }));
const oauthErrorRedirect = (isNative: boolean, origin: string, error: string): Response =>
  redirect(isNative ? `${NATIVE_CALLBACK}?error=${error}` : new URL(`/sign-in?error=${error}`, origin));
const okJson = (req: Request, payload: Record<string, unknown> = { ok: true }): Response =>
  noStore(applyCookies(req, new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } })));

const limitedByAuth = (error: NonNullable<AuthError>): boolean =>
  error.status === 429 || /rate limit|only request this after/i.test(error.message);
// Supabase resolves with AuthRetryableFetchError on gateway/network outages; verify/password treat any 5xx the same.
const unavailable = (error: AuthError, anyServerError: boolean): boolean =>
  !!error && (error.name === "AuthRetryableFetchError" || (anyServerError && typeof error.status === "number" && error.status >= 500));

async function call<T>(work: () => Promise<{ data?: T; error: AuthError }>, anyServerError: boolean): Promise<{ data?: T; error: AuthError }> {
  let result: { data?: T; error: AuthError };
  try { result = await work(); } catch (cause) { throw authUnavailable(cause); }
  if (unavailable(result.error, anyServerError)) throw authUnavailable({ name: result.error?.name, message: result.error?.message });
  return result;
}

// Sign-in hides unknown-account errors and rate limits behind generic codes to prevent enumeration.
export function otpFailure(create: boolean, error: AuthError): string | null {
  if (!error) return null;
  if (!create) return error.message === "Signups not allowed for otp" ? null : "send_failed";
  return limitedByAuth(error) ? "auth_rate_limited" : "send_failed";
}

async function guarded(req: Request, action: SignInAction, run: () => Promise<Response>): Promise<Response> {
  try {
    await enforceRateLimit(signInLimitKey(action, req), SIGN_IN_LIMIT, SIGN_IN_WINDOW_SECONDS);
    if (!/^application\/json\b/i.test((req.headers.get("content-type") ?? "").trim())) throw new HttpError(415, "unsupported_media_type", "Send JSON.");
    return noStore(await run());
  } catch (e) {
    return noStore(jsonError(e));
  }
}

export function handleOtp(req: Request): Promise<Response> {
  return guarded(req, "otp", async () => {
    const body = await readJson(req, OtpBody, MAX_BYTES);
    const emailRedirectTo = `${new URL(req.url).origin}/auth/callback?next=${encodeURIComponent(safeNextPath(body.next ?? null))}`;
    const { error } = await call(() => createRequestClient(req).auth.signInWithOtp({ email: body.email, options: { emailRedirectTo, shouldCreateUser: body.create } }), false);
    const failure = otpFailure(body.create, error);
    if (failure === "auth_rate_limited") throw rateLimited("Wait a minute, then try again.");
    if (failure) throw new HttpError(400, failure, "That did not send.");
    return okJson(req);
  });
}

function handleCredentialAuth<T>(
  req: Request, action: "verify" | "password", schema: z.ZodType<T>,
  auth: (body: T) => Promise<{ error: AuthError }>, failStatus: number, failCode: string, failMsg: string,
): Promise<Response> {
  return guarded(req, action, async () => {
    const body = await readJson(req, schema, MAX_BYTES);
    const { error } = await call(() => auth(body), true);
    if (error && limitedByAuth(error)) throw rateLimited();
    if (error) throw new HttpError(failStatus, failCode, failMsg);
    return okJson(req);
  });
}

export const handleVerify = (req: Request): Promise<Response> =>
  handleCredentialAuth(req, "verify", VerifyBody,
    (b) => createRequestClient(req).auth.verifyOtp({ email: b.email, token: b.code, type: "email" }),
    400, "invalid_code", "That code did not work.");

export const handlePassword = (req: Request): Promise<Response> =>
  handleCredentialAuth(req, "password", PasswordBody,
    (b) => createRequestClient(req).auth.signInWithPassword({ email: b.email, password: b.password }),
    401, "invalid_credentials", "That email and password did not match.");

export async function handleGoogleStart(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const isNative = url.searchParams.get("native") === "1";
  try {
    await enforceRateLimit(signInLimitKey("oauth", req), SIGN_IN_LIMIT * 2, SIGN_IN_WINDOW_SECONDS);
    if (isNative) {
      const codeChallenge = url.searchParams.get("code_challenge") ?? "";
      if (!PKCE_CHALLENGE.test(codeChallenge)) return oauthErrorRedirect(true, url.origin, "invalid_request");
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      if (!supabaseUrl) return oauthErrorRedirect(true, url.origin, "service_unavailable");
      const qs = new URLSearchParams({
        provider: "google", redirect_to: `${url.origin}/auth/callback?native=1`,
        code_challenge: codeChallenge, code_challenge_method: "s256",
      });
      return redirect(new URL(`/auth/v1/authorize?${qs}`, supabaseUrl));
    }
    const redirectTo = `${url.origin}/auth/callback?next=${encodeURIComponent(safeNextPath(url.searchParams.get("next")))}`;
    const { data, error } = await createRequestClient(req).auth.signInWithOAuth({ provider: "google", options: { redirectTo, skipBrowserRedirect: true } });
    if (error || !data?.url) return oauthErrorRedirect(false, url.origin, "oauth_unavailable");
    return noStore(applyCookies(req, redirect(new URL(data.url))));
  } catch (e) {
    if (e instanceof HttpError && e.code === "rate_limited") return oauthErrorRedirect(isNative, url.origin, "rate_limited");
    console.error("[auth-google] failed", e instanceof HttpError ? e.code : e instanceof Error ? e.name : "unknown");
    return oauthErrorRedirect(isNative, url.origin, "service_unavailable");
  }
}

type TokenPayload = { access_token?: unknown; refresh_token?: unknown; user?: { id?: unknown } | null };

export function handlePkceExchange(req: Request): Promise<Response> {
  return guarded(req, "exchange", async () => {
    const body = await readJson(req, ExchangeBody, MAX_BYTES);
    const { NEXT_PUBLIC_SUPABASE_URL: supabaseUrl, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: supabaseKey } = process.env;
    if (!supabaseUrl || !supabaseKey) throw authUnavailable();
    const tokenRes = await fetch(new URL("/auth/v1/token?grant_type=pkce", supabaseUrl), {
      method: "POST", headers: { "content-type": "application/json", apikey: supabaseKey },
      body: JSON.stringify({ auth_code: body.code, code_verifier: body.codeVerifier }),
    }).catch((cause) => { throw authUnavailable(cause); });
    if (tokenRes.status >= 500) throw authUnavailable({ message: `HTTP ${tokenRes.status}` });
    if (tokenRes.status === 429) throw rateLimited("Wait a minute, then try again.");
    if (!tokenRes.ok) throw exchangeFailed();
    const tokenPayload = await tokenRes.json().catch((cause) => { throw authUnavailable(cause); }) as TokenPayload | null;
    const accessToken = typeof tokenPayload?.access_token === "string" ? tokenPayload.access_token : "";
    const refreshToken = typeof tokenPayload?.refresh_token === "string" ? tokenPayload.refresh_token : "";
    if (!accessToken || !refreshToken) throw exchangeFailed();
    const { data, error } = await call(() => createRequestClient(req).auth.setSession({ access_token: accessToken, refresh_token: refreshToken }), true);
    if (error) throw exchangeFailed();
    return okJson(req, { ok: true, userId: data?.user?.id ?? (typeof tokenPayload?.user?.id === "string" ? tokenPayload.user.id : null) });
  });
}

import { randomUUID } from "node:crypto";
import { HttpError } from "@/lib/server/auth";
import { safeNextPath } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { applyCookies, createRequestClient } from "@/lib/supabase/server";
import type { CallbackError } from "./errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const redirect = (location: string, headers?: Record<string, string>) =>
  new Response(null, { status: 302, headers: { location, ...headers } });
const nativeRedirect = (query: string) => redirect(`mealcompanion://auth/callback?${query}`, { "cache-control": "no-store" });
const backToSignIn = (code: CallbackError, origin: string) => redirect(new URL(`/sign-in?error=${code}`, origin).toString());
// Trust Vercel's x-real-ip only; avoid shared anonymous bucket when absent.
const rateLimitKey = (req: Request) => `auth:callback:${req.headers.get("x-real-ip") ?? `anon:${randomUUID()}`}`;

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const isNative = url.searchParams.get("native") === "1";
  const fail = (code: CallbackError) => isNative ? nativeRedirect(`error=${code}`) : backToSignIn(code, url.origin);
  try {
    await enforceRateLimit(rateLimitKey(req), 20, 60);
    const oauthError = url.searchParams.get("error");
    if (oauthError) return fail(oauthError === "access_denied" ? "oauth_denied" : "oauth_unavailable");
    const code = url.searchParams.get("code");
    if (!code) return fail("missing_code");
    if (isNative) return nativeRedirect(`code=${encodeURIComponent(code)}`);
    const next = safeNextPath(url.searchParams.get("next"));
    const { error } = await createRequestClient(req).auth.exchangeCodeForSession(code);
    if (error) return backToSignIn("exchange_failed", url.origin);
    return applyCookies(req, redirect(new URL(next, url.origin).toString()));
  } catch (e) {
    if (e instanceof HttpError && e.code === "rate_limited") return fail("rate_limited");
    console.error("[auth-callback] failed", e instanceof HttpError ? e.code : e instanceof Error ? e.name : "unknown");
    return fail("service_unavailable");
  }
}

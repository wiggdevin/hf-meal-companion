/**
 * The magic-link landing (spec "API changes"). Exchanges the code for a
 * session, writes the session cookies onto the redirect, and only ever sends
 * the browser to a same-origin path.
 */

import { randomUUID } from "node:crypto";
import { HttpError } from "@/lib/server/auth";
import { safeNextPath } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { applyCookies, createRequestClient } from "@/lib/supabase/server";
import type { CallbackError } from "./errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function redirect(to: URL): Response {
  return new Response(null, { status: 302, headers: { location: to.toString() } });
}

function backToSignIn(code: CallbackError, origin: string): Response {
  return redirect(new URL(`/sign-in?error=${code}`, origin));
}

function nativeRedirect(query: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      location: `mealcompanion://auth/callback?${query}`,
      "cache-control": "no-store",
    },
  });
}

/**
 * Vercel's edge network sets `x-real-ip` to the address it actually accepted
 * the connection from and overwrites any client-supplied value, so it can be
 * trusted. `x-forwarded-for` cannot: a caller can set it to anything, so
 * keying the limiter on it lets an attacker rotate past `enforceRateLimit`
 * entirely. When neither header resolves an IP (local dev, tests), give the
 * request its own key instead of grouping every such caller into one shared
 * bucket that one heavy caller could exhaust for everybody else.
 */
function rateLimitKey(req: Request): string {
  const ip = req.headers.get("x-real-ip");
  return ip ? `auth:callback:${ip}` : `auth:callback:anon:${randomUUID()}`;
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const isNative = url.searchParams.get("native") === "1";
  const fail = (code: CallbackError): Response =>
    isNative ? nativeRedirect(`error=${code}`) : backToSignIn(code, url.origin);

  try {
    await enforceRateLimit(rateLimitKey(req), 20, 60);

    const oauthError = url.searchParams.get("error");
    if (oauthError) {
      return fail(oauthError === "access_denied" ? "oauth_denied" : "oauth_unavailable");
    }

    const code = url.searchParams.get("code");
    if (!code) {
      return fail("missing_code");
    }

    if (isNative) {
      return nativeRedirect(`code=${encodeURIComponent(code)}`);
    }

    const next = safeNextPath(url.searchParams.get("next"));
    const client = createRequestClient(req);
    const { error } = await client.auth.exchangeCodeForSession(code);
    if (error) {
      return backToSignIn("exchange_failed", url.origin);
    }

    return applyCookies(req, redirect(new URL(next, url.origin)));
  } catch (e) {
    // A landed top-level browser navigation (the user tapped the emailed link), so every
    // failure lands them back on /sign-in with a line to read, never a bare JSON body.
    if (e instanceof HttpError && e.code === "rate_limited") {
      return fail("rate_limited");
    }
    console.error("[auth-callback] failed", e instanceof HttpError ? e.code : e instanceof Error ? e.name : "unknown");
    return fail("service_unavailable");
  }
}

/** Per-request SSR Supabase client with WeakMap cookie and cache-header jars. */
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
export type CookieToSet = { name: string; value: string; options?: Record<string, unknown> };
const JARS = new WeakMap<Request, CookieToSet[]>();
const HEADER_JARS = new WeakMap<Request, Record<string, string>>();
export function parseCookieHeader(header: string | null): { name: string; value: string }[] {
  if (!header) return [];
  return header.split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
    const eq = part.indexOf("=");
    if (eq === -1) return { name: part, value: "" };
    const raw = part.slice(eq + 1).trim();
    try { return { name: part.slice(0, eq).trim(), value: decodeURIComponent(raw) }; }
    catch { return { name: part.slice(0, eq).trim(), value: raw }; }
  });
}
export function serializeCookie(cookie: CookieToSet): string {
  const o = (cookie.options ?? {}) as {
    path?: string; domain?: string; maxAge?: number; expires?: Date | string;
    httpOnly?: boolean; secure?: boolean; sameSite?: string;
  };
  const parts = [`${cookie.name}=${encodeURIComponent(cookie.value)}`, `Path=${o.path ?? "/"}`];
  if (o.domain) parts.push(`Domain=${o.domain}`);
  if (typeof o.maxAge === "number") parts.push(`Max-Age=${Math.floor(o.maxAge)}`);
  if (o.expires) parts.push(`Expires=${new Date(o.expires).toUTCString()}`);
  if (o.httpOnly) parts.push("HttpOnly");
  if (o.secure) parts.push("Secure");
  if (o.sameSite) parts.push(`SameSite=${o.sameSite.charAt(0).toUpperCase()}${o.sameSite.slice(1)}`);
  return parts.join("; ");
}
export function recordCookies(req: Request, cookies: CookieToSet[], headers?: Record<string, string>): void {
  const jar = JARS.get(req) ?? [];
  jar.push(...cookies);
  JARS.set(req, jar);
  if (headers && Object.keys(headers).length) HEADER_JARS.set(req, { ...HEADER_JARS.get(req), ...headers });
}
export const cookieJar = (req: Request): CookieToSet[] => JARS.get(req) ?? [];
export function applyCookies(req: Request, res: Response): Response {
  for (const cookie of cookieJar(req)) res.headers.append("set-cookie", serializeCookie(cookie));
  for (const [key, value] of Object.entries(HEADER_JARS.get(req) ?? {})) res.headers.set(key, value);
  return res;
}
export function createRequestClient(req: Request): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY not set");
  return createServerClient(url, key, {
    cookieOptions: { secure: true, sameSite: "lax" },
    cookies: {
      getAll: () => parseCookieHeader(req.headers.get("cookie")),
      setAll: (cookies, headers) => recordCookies(req, cookies as CookieToSet[], headers),
    },
  });
}

"use client";
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
/** The browser build leaves out what only the server uses (lib/supabase/not-in-browser.ts), so the type check refuses it here. */
export type BrowserClient = SupabaseClient & Record<"storage" | "realtime" | "functions" | "channel" | "getChannels" | "removeChannel" | "removeAllChannels", never>;
export function browserClient(opts: { fetch?: typeof fetch } = {}): BrowserClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY not set");
  }
  return createBrowserClient(url, key, {
    cookieOptions: { secure: true, sameSite: "lax" },
    ...(opts.fetch ? { global: { fetch: opts.fetch } } : {}),
  }) as BrowserClient;
}
export function safePath(next: string | null): string {
  if (!next) return "/";
  if (!next.startsWith("/")) return "/";
  if (next.startsWith("//") || next.startsWith("/\\")) return "/";
  for (let i = 0; i < next.length; i += 1) {
    if (next.charCodeAt(i) < 0x20) return "/";
  }
  return next;
}
export function callbackRedirectUrl(origin: string, next: string): string {
  return `${origin}/auth/callback?next=${encodeURIComponent(safePath(next))}`;
}

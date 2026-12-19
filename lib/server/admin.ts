/** Sole module that reads SUPABASE_SERVICE_ROLE_KEY. */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const AUTH = { auth: { persistSession: false, autoRefreshToken: false } };
let cached: SupabaseClient | null = null;

export function adminClient(): SupabaseClient {
  if (typeof window !== "undefined") throw new Error("lib/server/admin.ts is server-only and must never reach the browser bundle.");
  if (cached) return cached;
  const url = process.env.SUPABASE_URL ?? process.env.SUPABASE_TEST_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set");
  return (cached = createClient(url, key, AUTH));
}
export function adminClientForCli(opts: { production?: boolean } = {}): SupabaseClient {
  const testUrl = process.env.SUPABASE_TEST_URL; const testKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
  if (testUrl && testKey) { console.log(`target: branch ${new URL(testUrl).host}`); return createClient(testUrl, testKey, AUTH); }
  const url = process.env.SUPABASE_URL; const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("no Supabase target: export the branch TEST names, or the production names with --production");
  if (!opts.production) throw new Error(`refusing to target ${new URL(url).host} without --production (no branch TEST target in the environment)`);
  console.log(`target: production ${new URL(url).host}`);
  return createClient(url, key, AUTH);
}
export function adminClientForSeedTarget(
  target: { url: string; mode: "local" | "production" }, env: Record<string, string | undefined>,
): SupabaseClient {
  if (typeof window !== "undefined") throw new Error("Seed admin clients are server-only.");
  const configuredUrl = target.mode === "production" ? env.SUPABASE_URL : env.SUPABASE_TEST_URL;
  const key = target.mode === "production" ? env.SUPABASE_SERVICE_ROLE_KEY : env.SUPABASE_TEST_SERVICE_ROLE_KEY;
  if (!configuredUrl || !key) throw new Error(`${target.mode} Supabase URL or service key is missing`);
  if (new URL(configuredUrl).origin !== target.url) throw new Error("Seed target changed after confirmation");
  return createClient(target.url, key, AUTH);
}

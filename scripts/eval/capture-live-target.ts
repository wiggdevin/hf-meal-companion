import { KNOWN_PRODUCTION_REF } from "../priors/import-guard";
import { ADMIN_KEY_ENV } from "./_shared";

const REQUIRED = ["SUPABASE_TEST_URL", "SUPABASE_TEST_ANON_KEY", "SUPABASE_TEST_SERVICE_ROLE_KEY",
  "SEARCH_EVAL_EMAIL", "SEARCH_EVAL_PASSWORD"] as const;

export function validateCaptureLiveTarget(env: Record<string, string | undefined>): void {
  if (["SUPABASE_URL", ADMIN_KEY_ENV, "NEXT_PUBLIC_SUPABASE_URL"].some((k) => env[k])) {
    throw new Error("Live eval refuses ambient primary Supabase variables; use an isolated TEST environment.");
  }
  for (const k of REQUIRED) if (!env[k]) throw new Error(`Live eval requires ${k}; no production fallback.`);
  const raw = env.SUPABASE_TEST_URL!;
  if (raw.toLowerCase().includes(KNOWN_PRODUCTION_REF)) throw new Error("Live eval refuses the production Supabase project.");
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("Live eval requires a valid Supabase origin."); }
  const originOnly = !url.username && !url.password && !url.search && !url.hash && url.pathname === "/";
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && Boolean(url.port)
    && (url.protocol === "http:" || url.protocol === "https:");
  const hosted = /^[a-z0-9]{20}\.supabase\.co$/.test(url.hostname) && url.protocol === "https:" && !url.port;
  if (!originOnly || !(local || hosted)) {
    throw new Error("Live eval requires a loopback origin with a port or an HTTPS Supabase branch origin.");
  }
  if (!/^[^@\s]+@(?:[a-z0-9-]+\.)+test$/i.test(env.SEARCH_EVAL_EMAIL!)) {
    throw new Error("Live eval requires a synthetic .test account.");
  }
}

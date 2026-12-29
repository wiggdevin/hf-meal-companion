/** docs/readiness/flags.md names every rollout switch the app reads (W081). Names only, never values. */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const sources = [...["app", "lib", "components"].flatMap((root) => readdirSync(join(process.cwd(), root), { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.")).map((f) => join(root, f))), "middleware.ts", "next.config.ts"].map(read);
const names = (pattern: RegExp) => [...new Set(sources.flatMap((s) => [...s.matchAll(pattern)].map((m) => m[1])))].sort();
const READ = /\b(?:process\.env|env)(?:\??\.|\[["'])([A-Z][A-Z0-9_]+)/g;
const platform = /^(NODE_ENV|PORT|VERCEL|VERCEL_.*|NEXT_PUBLIC_(BUILD_SHA|DEV_FRESHNESS))$/;
/** Keys, addresses, limits and tuning: they are not switches. A new name goes here or gets a row. */
const NOT_SWITCHES = new Set(`
  AI_INTERACTIVE_SHARE CAPTURE_DAILY_HARD_CAP CAPTURE_DAILY_SOFT_CAP CRON_SECRET FDC_API_KEY GEMINI_API_KEY
  GOOGLE_CALENDAR_CLIENT_ID GOOGLE_CALENDAR_CLIENT_SECRET GOOGLE_CALENDAR_REDIRECT_URI HEALTH_TOKEN_KEY HEALTH_TOKEN_KEY_PREVIOUS HEALTH_TZ
  KROGER_CLIENT_ID KROGER_CLIENT_SECRET KROGER_REDIRECT_URI
  NEXT_PUBLIC_APPLE_HEALTH_SHORTCUT_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY NEXT_PUBLIC_SUPABASE_URL
  OPENROUTER_API_KEY OPENROUTER_APP_NAME OPENROUTER_SITE_URL OPS_METRICS_TOKEN OURA_CLIENT_ID OURA_CLIENT_SECRET
  OURA_REDIRECT_URI STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET SUPABASE_SERVICE_ROLE_KEY SUPABASE_TEST_SERVICE_ROLE_KEY
  SUPABASE_TEST_URL SUPABASE_URL TYPESAFE_API_KEY VAPID_PRIVATE_KEY
`.trim().split(/\s+/));

describe("the rollout switch record", () => {
  it("has a row for every name the code reads that is not listed as something else", () => {
    const record = read("docs/readiness/flags.md"), found = names(READ);
    expect(found.length).toBeGreaterThan(50);
    expect(found.filter((n) => !platform.test(n) && !NOT_SWITCHES.has(n) && !record.includes(`| \`${n}\` |`))).toEqual([]);
  });
  it("has every settable name the code reads in .env.example", () => {
    const listed = new Set([...read(".env.example").matchAll(/^(?:# )?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
    expect(names(/\bprocess\.env\.([A-Z][A-Z0-9_]+)/g).filter((n) => !platform.test(n) && !listed.has(n))).toEqual([]);
  });
});

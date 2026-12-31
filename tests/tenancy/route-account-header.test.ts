import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const [A, B, ROOT] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", process.cwd()];
const queries: string[] = [];
const getClaims = vi.fn();
function noQueryClient(label: string) {
  const refuse = (what: string) => () => {
    queries.push(`${label}.${what}`);
    throw new Error(`${label}.${what}: no query may run before the account check`);
  };
  return { auth: { getClaims, admin: new Proxy({}, { get: (_t, k) => refuse(`auth.admin.${String(k)}`) }) },
    from: refuse("from"), rpc: refuse("rpc"), schema: refuse("schema"), storage: { from: refuse("storage.from") } };
}
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => noQueryClient("session") }));
vi.mock("@/lib/server/admin", async (orig) => ({ ...(await orig<object>()), adminClient: () => noQueryClient("admin") }));
const NOT_COOKIE: Record<string, string> = {
  "app/api/auth/otp/route.ts": "sign-in (W052): no session yet; IP-limited",
  "app/api/auth/password/route.ts": "sign-in (W052): no session yet; IP-limited",
  "app/api/auth/verify/route.ts": "sign-in (W052): creates session; IP-limited",
  "app/api/auth/google/route.ts": "sign-in (W052): starts Google OAuth; IP-limited",
  "app/api/auth/exchange/route.ts": "sign-in (W052): exchanges PKCE code; IP-limited",
  "app/api/billing/webhook/route.ts": "payment provider callback: signature over the raw body",
  "app/api/calendar/callback/route.ts": "OAuth redirect: signed-in session bound to its oauth_states row",
  "app/api/calendar/feed/[file]/route.ts": "calendar apps, signed out: secret token in the address, matched by hash; IP-limited",
  "app/api/client-errors/route.ts": "crash reports (W053): no session; IP-limited",
  "app/api/dev/sign-in/route.ts": "dev-only sign-in: refused outside local dev",
  "app/api/health/route.ts": "uptime probe: no session, no user data",
  "app/api/health/ingest/route.ts": "per-source bearer token (health-tokens)",
  "app/api/health/oura/callback/route.ts": "OAuth redirect: signed-in session bound to its oauth_states row",
  "app/api/shopping/kroger/callback/route.ts": "OAuth redirect: signed-in session bound to its sealed cart cookie and state",
  "app/api/ops/metrics/route.ts": "internal ops metrics: OPS_METRICS_TOKEN bearer",
  "app/api/ops/v1/funnel/route.ts": "operations API: OPS_KEY_FUNNEL bearer",
  "app/api/ops/v1/commerce/route.ts": "operations API: OPS_KEY_COMMERCE bearer",
  "app/api/ops/v1/refunds/route.ts": "operations API: OPS_KEY_CASES bearer",
  "app/api/ops/v1/refunds/[ref]/route.ts": "operations API: OPS_KEY_CASES bearer",
  "app/api/ops/v1/cases/route.ts": "operations API: OPS_KEY_CASES bearer",
  "app/api/ops/v1/cases/templates/route.ts": "operations API: OPS_KEY_CASES bearer",
  "app/api/ops/v1/cases/[ref]/reply/route.ts": "operations API: OPS_KEY_CASE_REPLY bearer, OPS_KEY_CASES to read",
  "app/api/ops/v1/events/delivery/route.ts": "email provider callback: signature over the raw body",
  "app/api/ops/v1/partners/route.ts": "operations API: OPS_KEY_PARTNERS bearer",
  "app/api/ops/v1/releases/current/route.ts": "operations API: OPS_KEY_RELEASE bearer",
  "app/api/mcp/route.ts": "per-user personal access token (bearer)",
  "app/api/warm/route.ts": "foreground warm ping: no session, no db read",
  ...Object.fromEntries(["cron/food-recalls", "jobs/backup", "jobs/billing-events", "jobs/billing-reconcile", "jobs/estimate", "jobs/facet-warm", "jobs/media-sweep",
    "jobs/onboarding-events-purge", "jobs/oura-pull", "jobs/reminders", "jobs/retention-purge", "jobs/signal-purge",
    "jobs/spend-sweep", "jobs/weekly-proposal", "jobs/weekly-review"].map((p) => [`app/api/${p}/route.ts`, "cron: CRON_SECRET bearer"])),
};
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const routeFiles = (readdirSync(path.join(ROOT, "app/api"), { recursive: true }) as string[])
  .filter((f) => /(^|\/)route\.ts$/.test(f)).map((f) => path.join("app/api", f)).sort();
const handlers = routeFiles.flatMap((file) => {
  const src = readFileSync(path.join(ROOT, file), "utf8");
  return METHODS.filter((m) => new RegExp(`export\\s+(?:async\\s+)?(?:function|const)\\s+${m}\\b`).test(src)
    || new RegExp(`export\\s*\\{[^}]*\\b${m}\\b[^}]*\\}`).test(src)).map((method) => ({ file, method }));
});
const cookieHandlers = handlers.filter((h) => !(h.file in NOT_COOKIE));
const context = { params: Promise.resolve(new Proxy({}, { get: () => A })) };
const FLAGS = { COACH_ENABLED: "1", HEALTH_INGEST_ENABLED: "1", FEATURE_SCAN: "1",
  TASTE_CHIPS_ENABLED: "1", RECIPE_PLANNING_USER_IDS: "*", CONDITION_PACKS_ENABLED: "1", ACCOUNT_DELETION_ENABLED: "1",
  MEMBERSHIP_ENABLED: "1", HOUSEHOLD_PLAN_ENABLED: "1", REFUND_REQUEST_DAYS: "30", CHEF_PARTNERS_ENABLED: "1" };
async function call(file: string, method: string, headers: Record<string, string>): Promise<Response> {
  const mod = await import(/* @vite-ignore */ path.join(ROOT, file)) as Record<string, unknown>;
  const url = `https://app.test/${file.replace(/^app\//, "").replace(/\/route\.ts$/, "")}?date=2026-10-11`;
  const init: RequestInit = { method, headers: { "content-type": "application/json", "x-real-ip": "203.0.113.9", ...headers } };
  if (method !== "GET") init.body = "{}";
  return (mod[method] as (req: Request, ctx: unknown) => Promise<Response>)(new Request(url, init), context);
}
beforeEach(() => {
  for (const [k, v] of Object.entries(FLAGS)) vi.stubEnv(k, v);
  queries.length = 0;
  getClaims.mockReset().mockResolvedValue({ data: { claims: { sub: B } }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); });
describe("route inventory (W055)", () => {
  it("finds every route and handler; allowlisted routes exist, have reasons, and skip requireUser", () => {
    expect([routeFiles.length > 100, cookieHandlers.length > 100]).toEqual([true, true]);
    for (const file of routeFiles) expect(handlers.some((h) => h.file === file), file).toBe(true);
    for (const [file, reason] of Object.entries(NOT_COOKIE)) {
      expect(routeFiles, file).toContain(file);
      expect(reason.length).toBeGreaterThan(10);
      expect(readFileSync(path.join(ROOT, file), "utf8"), file).not.toMatch(/require(?:Recipe)?User\(/);
    }
  });
});
describe("every cookie route checks x-smc-account before any query (W055)", () => {
  it.each([{ label: "no header", hdr: {} as Record<string, string>, status: 401, error: "account_header_required" },
    { label: "another account's header", hdr: { "x-smc-account": A }, status: 409, error: "account_mismatch" },
  ])("$label → $status", { timeout: 30_000 }, async ({ hdr, status, error }) => {
    for (const { file, method } of cookieHandlers) {
      queries.length = 0;
      const res = await call(file, method, hdr);
      expect([queries, res.status], `${method} ${file}`).toEqual([[], status]);
      await expect(res.json(), `${method} ${file}`).resolves.toMatchObject({ error });
    }
  });
});

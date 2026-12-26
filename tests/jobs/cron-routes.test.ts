import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { autoImplementMethods } from "next/dist/server/route-modules/app-route/helpers/auto-implement-methods";
import type { AppRouteHandlers } from "next/dist/server/route-modules/app-route/module";
import { DEFAULT_TZ } from "@/lib/health/contract";
import { asyncGen, cronReq, expectJson, listingChain, noopJobCursors } from "../server/_helpers";
const mocked = vi.hoisted(() => ({
  expiredCounts: 0, noExpired: false, spendSweeps: 0, signalPurges: 0, onboardingEventsPurges: 0, retentionPurges: 0, billingClaims: 0,
  deleteMedia: vi.fn(async () => undefined), pullTwoDays: vi.fn(async () => ({ inserted: 1, updated: 0, skipped: 0 })),
  runEstimate: vi.fn(async () => ({ status: "estimating", tdeeKcal: 2200 })),
  writeWeeklyReview: vi.fn(async (_a: unknown, _u: string, _w: string) =>
    ({ threadId: "thread-1", messageId: "message-1", duplicate: false })),
  accountIds: vi.fn(), accountZones: vi.fn(), timeZoneFor: vi.fn(async (_a: unknown, _u: string) => "UTC"),
  upload: vi.fn(async (_p: string, b: unknown) => {
    if (b instanceof ReadableStream) await new Response(b).arrayBuffer(); return { error: null };
  }),
  refreshFoodRecalls: vi.fn(async () => ({ since: "2026-01-01", fetched: 0, written: 0, skipped: 0 })),
  reconcileBilling: vi.fn(async () => ({ periods: [], failed: 0 })),
  sendDueReminders: vi.fn(async () => ({ sent: 0, no_phone: 0, failed: 0, missed: 0 })),
  warmEatsFacets: vi.fn(async () => ({ foods: 0, warmed: 0, skipped: 0, errors: 0, stoppedEarly: false })),
}));
const emptyChain = { order: () => emptyChain, range: async () => ({ data: [], error: null }),
  limit: async () => ({ data: [], error: null }) };
const rpcCount: Record<string, () => number | []> = {
  billing_claim_events: () => (mocked.billingClaims += 1, []),
  ai_spend_expired_count: () => (mocked.noExpired ? 0 : mocked.expiredCounts++ % 2 === 0 ? 1 : 0),
  ai_spend_sweep: () => (mocked.spendSweeps += 1, 1), food_signal_events_purge: () => (mocked.signalPurges += 1, 3),
  onboarding_events_purge: () => (mocked.onboardingEventsPurges += 1, 3),
  client_timings_purge: () => (mocked.retentionPurges += 1, 3),
  ai_calls_purge: () => 3, job_runs_purge: () => 3, recipe_plan_previews_purge: () => 3,
};
const rowChain = (row: Record<string, unknown>) => {
  const maybe = { eq: () => maybe, maybeSingle: async () => ({ data: row, error: null }) };
  return { select: () => ({ ...emptyChain, eq: () => maybe }) };
};
const TABLES: Record<string, () => unknown> = {
  job_cursors: () => noopJobCursors(),
  media_objects: () => ({ select: () => listingChain([
    { path: "media/user-1/11111111-1111-4111-8111-111111111111.jpg", user_id: "user-1" }]) }),
  health_sources: () => ({ select: () => listingChain([{ id: "source-1", user_id: "user-1", oauth: "sealed" }]) }),
  user_settings: () => rowChain({ time_zone: "UTC" }), expenditure_estimates: () => rowChain({ id: "estimate-1" }),
  job_runs: () => ({ insert: (r: unknown) => ({ select: async () => ({ data: [r], error: null }) }),
    update: () => ({ match: async () => ({ error: null }) }) }),
  backup_runs: () => ({ upsert: async () => ({ error: null }) }),
};
const admin = {
  from: (t: string) => TABLES[t]?.() ?? { select: () => emptyChain },
  rpc: vi.fn(async (fn: string, args?: Record<string, unknown>) => fn === "claim_job_cursor" && args?.p_job === "backup"
    ? { data: [{ after_key: null, listed: false, retry_keys: [], relist: false, done: false,
      pass_started_at: new Date().toISOString() }], error: null }
    : { data: rpcCount[fn] ? rpcCount[fn]() : "proposal-1", error: null }),
  storage: { from: () => ({ upload: mocked.upload }) },
};
vi.mock("@/lib/server/admin", () => ({ adminClient: () => admin }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/media", async (o) => ({ ...(await o<typeof import("@/lib/server/media")>()), deleteMedia: mocked.deleteMedia }));
vi.mock("@/lib/server/oura", () => ({ pullTwoDays: mocked.pullTwoDays }));
vi.mock("@/lib/server/expenditure", () => ({ runEstimate: mocked.runEstimate,
  upsertEstimate: vi.fn(async () => undefined), timeZoneFor: mocked.timeZoneFor }));
vi.mock("@/lib/server/health-daily", () => ({ weighInsKg: vi.fn(async () => []), mergedDays: vi.fn(async () => []) }));
vi.mock("@/lib/server/coach", () => ({ writeWeeklyReview: mocked.writeWeeklyReview }));
vi.mock("@/lib/server/food-recalls", () => ({ refreshFoodRecalls: mocked.refreshFoodRecalls }));
vi.mock("@/lib/server/billing/reconcile", () => ({ reconcileBilling: mocked.reconcileBilling }));
vi.mock("@/lib/server/reminder-sender", () => ({ sendDueReminders: mocked.sendDueReminders }));
vi.mock("@/lib/server/eats-facet-warm", () => ({ warmEatsFacets: mocked.warmEatsFacets }));
vi.mock("@/lib/server/targets", () => ({ activeProfile: vi.fn(async () => ({ kcal_train: 2200, kcal_rest: 2000 })) }));
vi.mock("@/lib/proposal", () => ({ buildProposal: vi.fn(() => ({ kind: "proposal", proposed: {
  kcalTrain: 2210, kcalRest: 2010, proteinG: 150, fatG: 60, carbG: 200,
  deltaKcalTrain: 10, deltaKcalRest: 10, raisedToFloor: false } })) }));
vi.mock("@/lib/server/jobs", async (o) => ({ ...(await o<typeof import("@/lib/server/jobs")>()),
  accountIds: mocked.accountIds, accountZones: mocked.accountZones, inWeeklyReviewWindow: () => true, weeklyReviewDue: () => true,
  takeLock: vi.fn(async () => true), releaseLock: vi.fn(async () => undefined) }));
type CronRoute = Omit<AppRouteHandlers, "GET" | "POST"> & { GET?: (r: Request) => Response | Promise<Response>;
  POST?: (r: Request) => Response | Promise<Response> };
const ROUTES: Record<string, [() => Promise<CronRoute>, () => number]> = {
  "/api/jobs/backup": [() => import("@/app/api/jobs/backup/route"),
    () => mocked.upload.mock.calls.filter(([p]) => !p.includes("/part-")).length],
  "/api/jobs/billing-events": [() => import("@/app/api/jobs/billing-events/route"),
    () => mocked.billingClaims],
  "/api/jobs/billing-reconcile": [() => import("@/app/api/jobs/billing-reconcile/route"),
    () => mocked.reconcileBilling.mock.calls.length],
  "/api/jobs/estimate": [() => import("@/app/api/jobs/estimate/route"), () => mocked.runEstimate.mock.calls.length],
  "/api/cron/food-recalls": [() => import("@/app/api/cron/food-recalls/route"), () => mocked.refreshFoodRecalls.mock.calls.length],
  "/api/jobs/facet-warm": [() => import("@/app/api/jobs/facet-warm/route"), () => mocked.warmEatsFacets.mock.calls.length],
  "/api/jobs/media-sweep": [() => import("@/app/api/jobs/media-sweep/route"), () => mocked.deleteMedia.mock.calls.length],
  "/api/jobs/oura-pull": [() => import("@/app/api/jobs/oura-pull/route"), () => mocked.pullTwoDays.mock.calls.length],
  "/api/jobs/weekly-proposal": [() => import("@/app/api/jobs/weekly-proposal/route"), () => mocked.runEstimate.mock.calls.length],
  "/api/jobs/weekly-review": [() => import("@/app/api/jobs/weekly-review/route"), () => mocked.writeWeeklyReview.mock.calls.length],
  "/api/jobs/spend-sweep": [() => import("@/app/api/jobs/spend-sweep/route"), () => mocked.spendSweeps],
  "/api/jobs/reminders": [() => import("@/app/api/jobs/reminders/route"), () => mocked.sendDueReminders.mock.calls.length],
  "/api/jobs/signal-purge": [() => import("@/app/api/jobs/signal-purge/route"), () => mocked.signalPurges],
  "/api/jobs/onboarding-events-purge": [() => import("@/app/api/jobs/onboarding-events-purge/route"), () => mocked.onboardingEventsPurges],
  "/api/jobs/retention-purge": [() => import("@/app/api/jobs/retention-purge/route"), () => mocked.retentionPurges],
};
const manifest = JSON.parse(readFileSync(resolve(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string }[] };
const req = (p: string, m: "GET" | "POST" = "GET", tok?: string) => cronReq(`https://app.test${p}`, m, tok);
const OWNERS = new Set(["/api/jobs/estimate", "/api/jobs/facet-warm", "/api/jobs/weekly-proposal", "/api/jobs/weekly-review"]);
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(mocked, { expiredCounts: 0, noExpired: false, spendSweeps: 0, signalPurges: 0,
    onboardingEventsPurges: 0, retentionPurges: 0, billingClaims: 0 });
  for (const [k, v] of [["CRON_SECRET", "cron-secret"], ["ESTIMATOR_ENABLED", "1"],
    ["HEALTH_INGEST_ENABLED", "1"], ["COACH_ENABLED", "1"], ["VAPID_PRIVATE_KEY", Buffer.alloc(32, 7).toString("base64")],
    ["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", ""],
    ["STRIPE_SECRET_KEY", "sk_test_cron1"], ["STRIPE_WEBHOOK_SECRET", "whsec_cron1"]]) vi.stubEnv(k, v);
  mocked.accountIds.mockImplementation(() => asyncGen(["user-1", "user-2"]));
  mocked.accountZones.mockImplementation(() => asyncGen([{ userId: "user-1", timeZone: "UTC" }, { userId: "user-2", timeZone: "UTC" }]));
  mocked.timeZoneFor.mockImplementation(async () => DEFAULT_TZ);
});
afterEach(() => vi.unstubAllEnvs());
describe("Vercel cron route registration", () => {
  it.each(manifest.crons)("$path exports GET, guards bearer token, runs matching POST, rejects PUT", async ({ path }) => {
    const entry = ROUTES[path]; expect(entry?.[0], `${path} is missing from the route test registry`).toBeTypeOf("function");
    const route = await entry[0](); expect(route.GET, `${path} does not export GET`).toBeTypeOf("function");
    expect([(await route.GET!(req(path))).status, (await route.GET!(req(path, "GET", "wrong"))).status]).toEqual([401, 401]);
    expect(entry[1]()).toBe(0);
    const post = await route.POST!(req(path, "POST", "cron-secret")), get = await route.GET!(req(path, "GET", "cron-secret"));
    expect([get.status, post.status]).toEqual([200, 200]);
    expect(entry[1]()).toBe(OWNERS.has(path) || path === "/api/jobs/spend-sweep" ? 4 : 2);
    const res = await autoImplementMethods(route as AppRouteHandlers)
      .PUT(new Request(`https://app.test${path}`, { method: "PUT" }) as never, {});
    expect(res).toBeInstanceOf(Response); expect((res as Response).status).toBe(405);
  });
  it("sends no reminders without the key, and says whose messages they are with it", async () => {
    const { GET } = await ROUTES["/api/jobs/reminders"][0](), get = () => GET!(req("/api/jobs/reminders", "GET", "cron-secret"));
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "app.example"); expect(await expectJson(await get(), 200)).toMatchObject({ on: true, sent: 0 });
    expect(mocked.sendDueReminders).toHaveBeenCalledExactlyOnceWith(admin, expect.objectContaining({ publicKey: expect.any(String) }), { site: "https://app.example" });
    vi.stubEnv("VAPID_PRIVATE_KEY", ""); expect(await expectJson(await get(), 200)).toEqual({ on: false }); expect(mocked.sendDueReminders).toHaveBeenCalledOnce();
  });
  it("runs spend sweep without expired holds and weekly review per user timezone", async () => {
    mocked.noExpired = true;
    const sweepRoute = await ROUTES["/api/jobs/spend-sweep"][0]();
    expect(await expectJson(await sweepRoute.GET!(req("/api/jobs/spend-sweep", "GET", "cron-secret")), 200))
      .toEqual({ passes: 1, remaining: 0 });
    expect(mocked.spendSweeps).toBe(1);
    const review = await ROUTES["/api/jobs/weekly-review"][0]();
    expect((await review.GET!(req("/api/jobs/weekly-review", "GET", "cron-secret"))).status).toBe(200);
    expect(mocked.writeWeeklyReview.mock.calls.map((c) => c[1])).toEqual(["user-1", "user-2"]);
    mocked.writeWeeklyReview.mockClear();
    mocked.accountZones.mockImplementation(() => asyncGen([
      { userId: "user-1", timeZone: "UTC" }, { userId: "user-2", timeZone: "Pacific/Auckland" }]));
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-09-20T23:30:00.000Z"));
    try { expect((await review.GET!(req("/api/jobs/weekly-review", "GET", "cron-secret"))).status).toBe(200); }
    finally { vi.useRealTimers(); }
    const byUser = Object.fromEntries(mocked.writeWeeklyReview.mock.calls.map((c) => [c[1], c[2]]));
    expect([byUser["user-1"], byUser["user-2"]]).toEqual(["2026-09-14", "2026-09-21"]);
    expect(byUser["user-1"]).not.toBe(byUser["user-2"]);
  });
});

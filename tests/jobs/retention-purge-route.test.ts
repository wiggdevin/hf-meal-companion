import { beforeEach, describe, expect, it, vi } from "vitest";
import { cronReq, expectJson } from "../server/_helpers";
const TABLES = ["client_timings", "ai_calls", "job_runs", "recipe_plan_previews"] as const;
const mocked = vi.hoisted(() => ({
  results: {} as Record<string, { data: unknown; error: unknown }[]>, calls: [] as string[],
  counts: {} as Record<string, number[]>, countFails: new Set<string>(), countHangs: new Set<string>(),
  countReads: [] as string[], aborted: [] as string[], onRpc: undefined as ((fn: string) => void) | undefined,
}));
const admin = {
  rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
    if (!fn.endsWith("_purge") || args.p_max !== 5000) throw new Error(`unexpected ${fn}`);
    mocked.calls.push(fn); mocked.onRpc?.(fn);
    return mocked.results[fn]?.shift() ?? { data: 0, error: null };
  }),
  from: (table: string) => ({ select: (_c: string, opts: { count: string; head: boolean }) => ({
    abortSignal: async (signal: AbortSignal) => {
      if (opts.count !== "exact" || !opts.head) throw new Error("not a head count");
      mocked.countReads.push(table);
      if (mocked.countHangs.has(table)) return new Promise((resolve) => signal.addEventListener("abort", () => {
        mocked.aborted.push(table); resolve({ count: null, error: { code: "20", message: "AbortError" } });
      }));
      return mocked.countFails.has(table) ? { count: null, error: { code: "57014" } }
        : { count: mocked.counts[table]?.shift() ?? 0, error: null };
    },
  }) }),
};
vi.mock("@/lib/server/admin", () => ({ adminClient: () => admin }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
const { enforceRateLimit } = await import("@/lib/server/ratelimit");
const { GET, POST } = await import("@/app/api/jobs/retention-purge/route");
const cron = (tok?: string, m: "GET" | "POST" = "GET") => cronReq("https://app.test/api/jobs/retention-purge", m, tok);
const get = () => GET(cron("cron-secret")), full = { data: 5000, error: null };
const step = async (...ms: number[]) => { for (const m of ms) await vi.advanceTimersByTimeAsync(m); };
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(mocked, { results: {}, calls: [], counts: {}, countFails: new Set(), countHangs: new Set(),
    countReads: [], aborted: [], onRpc: undefined });
  vi.useRealTimers(); vi.restoreAllMocks(); vi.stubEnv("CRON_SECRET", "cron-secret");
});
describe("retention purge job", () => {
  it("guards secret before rate limit, drains batches with counts, and reports partial/total failures", async () => {
    expect([(await GET(cron())).status, (await GET(cron("wrong"))).status]).toEqual([401, 401]);
    expect(enforceRateLimit).not.toHaveBeenCalled(); expect(mocked.calls).toEqual([]);
    expect((await POST(cron("cron-secret", "POST"))).status).toBe(200);
    expect(enforceRateLimit).toHaveBeenCalledWith("jobs:retention-purge", 12, 3600);
    mocked.calls = [];
    mocked.results = { client_timings_purge: [full, full, { data: 7, error: null }], ai_calls_purge: [{ data: 3, error: null }] };
    mocked.counts = { client_timings: [10_100, 93], ai_calls: [50, 47], job_runs: [5, 5], recipe_plan_previews: [0, 0] };
    expect(await expectJson(await get(), 200)).toEqual({ purged: 10_010, passes: 6, tables: {
      client_timings: { purged: 10_007, passes: 3, before: 10_100, after: 93 },
      ai_calls: { purged: 3, passes: 1, before: 50, after: 47 },
      job_runs: { purged: 0, passes: 1, before: 5, after: 5 }, recipe_plan_previews: { purged: 0, passes: 1, before: 0, after: 0 },
    } });
    expect(mocked.calls).toEqual([...Array(3).fill("client_timings_purge"), ...TABLES.slice(1).map((t) => `${t}_purge`)]);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocked.results = { ai_calls_purge: [{ data: null, error: { code: "57014" } }], job_runs_purge: [{ data: 2, error: null }] };
    mocked.countFails.add("job_runs");
    const body = await expectJson<{ purged: number; incomplete?: true;
      tables: Record<string, { purged: number; before: number | null; incomplete?: true }> }>(await get(), 200);
    expect(body).toMatchObject({ purged: 2, incomplete: true });
    expect(body.tables.ai_calls).toMatchObject({ purged: 0, incomplete: true });
    expect(body.tables.job_runs).toMatchObject({ purged: 2, before: null });
    expect(body.tables.recipe_plan_previews.incomplete).toBeUndefined();
    expect(JSON.stringify(error.mock.calls)).toContain("57014");
    mocked.results = Object.fromEntries(TABLES.map((t) => [`${t}_purge`, [{ data: null, error: { code: "42501" } }]]));
    expect((await get()).status).toBe(500);
  });
  it("aborts hanging counts and bounds/skips final counts past report end", async () => {
    vi.useFakeTimers(); mocked.countHangs.add("ai_calls");
    let pending = get(); await step(15_000, 15_000);
    let body = await expectJson<{ tables: Record<string, { before: number | null; after: number | null }> }>(await pending, 200);
    expect(body.tables.ai_calls).toMatchObject({ before: null, after: null });
    expect(mocked.aborted).toEqual(["ai_calls", "ai_calls"]);
    mocked.countHangs = new Set(["job_runs"]); mocked.aborted = []; const start = Date.now();
    mocked.onRpc = (fn) => { if (fn === "recipe_plan_previews_purge") vi.setSystemTime(start + 285_000); };
    mocked.counts = { client_timings: [1, 1], ai_calls: [1, 1], job_runs: [], recipe_plan_previews: [1, 1] };
    pending = get(); await step(15_000, 5_000); body = await expectJson(await pending, 200);
    expect([body.tables.job_runs.after, body.tables.client_timings.after, mocked.aborted])
      .toEqual([null, 1, ["job_runs", "job_runs"]]);
    expect(Date.now()).toBeLessThanOrEqual(start + 290_000);
    mocked.countHangs.clear(); mocked.countReads = []; vi.setSystemTime(start + 400_000); const late = Date.now();
    mocked.onRpc = (fn) => { if (fn === "recipe_plan_previews_purge") vi.setSystemTime(late + 291_000); };
    pending = get(); await step(0); body = await expectJson(await pending, 200);
    expect([Object.values(body.tables).map((t) => t.after), mocked.countReads.length]).toEqual([[null, null, null, null], 4]);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { cronReq, expectJson } from "../server/_helpers";
const mocked = vi.hoisted(() => ({ results: [] as { data: unknown; error: unknown }[], calls: 0 }));
const admin = { rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
  if (fn !== "food_signal_events_purge" || args.p_max !== 5000) throw new Error(`unexpected ${fn}`);
  mocked.calls += 1; return mocked.results.shift() ?? { data: 0, error: null };
}) };
vi.mock("@/lib/server/admin", () => ({ adminClient: () => admin }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
const { enforceRateLimit } = await import("@/lib/server/ratelimit");
const { GET, POST } = await import("@/app/api/jobs/signal-purge/route");
const cron = (tok?: string, m: "GET" | "POST" = "GET") => cronReq("https://app.test/api/jobs/signal-purge", m, tok);
beforeEach(() => { vi.clearAllMocks(); Object.assign(mocked, { results: [], calls: 0 }); vi.stubEnv("CRON_SECRET", "cron-secret"); });
describe("signal purge job", () => {
  it("guards cron secret before rate limit, drains batches, and reports failures", async () => {
    expect((await GET(cron("wrong"))).status).toBe(401);
    expect(enforceRateLimit).not.toHaveBeenCalled(); expect(mocked.calls).toBe(0);
    expect((await POST(cron("cron-secret", "POST"))).status).toBe(200);
    expect(enforceRateLimit).toHaveBeenCalledWith("jobs:signal-purge", 12, 3600);
    mocked.calls = 0;
    mocked.results = [{ data: 5000, error: null }, { data: 5000, error: null }, { data: 12, error: null }];
    expect([await expectJson(await GET(cron("cron-secret")), 200), mocked.calls]).toEqual([{ purged: 10_012, passes: 3 }, 3]);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocked.results = [{ data: null, error: { code: "57014" } }];
    expect((await GET(cron("cron-secret"))).status).toBe(500);
    mocked.results = [{ data: 5000, error: null }, { data: null, error: { code: "57014" } }];
    expect(await expectJson(await GET(cron("cron-secret")), 200)).toEqual({ purged: 5000, passes: 2, incomplete: true });
    expect(JSON.stringify(error.mock.calls)).toContain("57014");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drainEvents, HANDLER_TIMEOUT_MS, LEASE_SECONDS, retryDelayMs, type EventResult, type EventStore } from "@/lib/server/billing/drain-events";
import { resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { cronReq } from "../server/_helpers";

const adminCalls = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/admin", () => ({ adminClient: adminCalls }));
const { GET, POST } = await import("@/app/api/jobs/billing-events/route");

type Row = { ref: string; type: string; attempts: number; leaseUntil: number; retryAt: number; outcome: string | null };
type Event = Pick<Row, "ref" | "type" | "attempts">;
/** The rules of the real queue: one lease at a time, and only the latest claim may finish. */
function queue(refs: string[]) {
  const rows: Row[] = refs.map((ref) => ({ ref, type: "subscription.updated", attempts: 0, leaseUntil: 0, retryAt: 0, outcome: null }));
  const store: EventStore<Event> = {
    async claim(limit, leaseSeconds) {
      const due = rows.filter((r) => r.outcome === null && r.leaseUntil <= Date.now() && r.retryAt <= Date.now()).slice(0, limit);
      return due.map((r) => {
        r.attempts += 1; r.leaseUntil = Date.now() + leaseSeconds * 1000;
        return { ref: r.ref, type: r.type, attempts: r.attempts };
      });
    },
    async finish(event, result: EventResult) {
      const row = rows.find((r) => r.ref === event.ref)!;
      if (row.attempts !== event.attempts || row.outcome !== null) return false;
      row.leaseUntil = 0;
      if (result.kind === "processed") row.outcome = result.outcome; else row.retryAt = result.at.getTime();
      return true;
    },
  };
  return { rows, store };
}
const soon = () => Date.now() + 50_000;
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2040-01-01T00:00:00Z") });
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); setRateLimitStore(null); errors.mockRestore(); });

describe("draining stored provider events", () => {
  it("handles every event once when two runs drain at the same time", async () => {
    const { rows, store } = queue(["a", "b", "c", "d", "e"]);
    const handled: string[] = [];
    const handle = async (event: Event) => { await Promise.resolve(); handled.push(event.ref); return "applied"; };
    const reports = await Promise.all([drainEvents({ store, handle, deadline: soon() }), drainEvents({ store, handle, deadline: soon() })]);
    expect([...handled].sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(reports.map((r) => r.processed).reduce((a, b) => a + b)).toBe(5);
    expect(reports.every((r) => r.processed > 0 && r.lost === 0)).toBe(true);
    expect(rows.every((r) => r.outcome === "applied" && r.attempts === 1)).toBe(true);
    expect(await drainEvents({ store, handle, deadline: soon() })).toEqual({ processed: 0, retried: 0, lost: 0 });
  });

  it("delays a failed event, goes on with the others, and logs no message", async () => {
    const { rows, store } = queue(["bad", "vague", "good"]);
    const handle = async (event: Event) => {
      if (event.ref === "bad") throw new Error("secret detail");
      return event.ref === "vague" ? "Not a code" : "applied";
    };
    expect(await drainEvents({ store, handle, deadline: soon() })).toEqual({ processed: 1, retried: 2, lost: 0 });
    expect(rows.map((r) => [r.outcome, r.retryAt - Date.now()])).toEqual([[null, 60_000], [null, 60_000], ["applied", -Date.now()]]);
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(/secret detail|Not a code/);
    vi.setSystemTime(Date.now() + 60_000);
    expect((await drainEvents({ store, handle: async () => "applied", deadline: soon() })).processed).toBe(2);
  });

  it("stops waiting for a handler that hangs, within the lease", async () => {
    const { rows, store } = queue(["slow"]);
    let aborted = false;
    const run = drainEvents({ store, deadline: soon(), handle: (_event, signal) => new Promise(() => {
      signal.addEventListener("abort", () => { aborted = true; });
    }) });
    await vi.advanceTimersByTimeAsync(HANDLER_TIMEOUT_MS);
    expect([await run, aborted, rows[0].outcome]).toEqual([{ processed: 0, retried: 1, lost: 0 }, true, null]);
    expect(HANDLER_TIMEOUT_MS).toBeLessThan(LEASE_SECONDS * 1000);
  });

  it("tries again when a handler answers only because it was cancelled", async () => {
    const { rows, store } = queue(["slow"]);
    const run = drainEvents({ store, deadline: soon(), handle: (_event, signal) => new Promise((resolve) => {
      signal.addEventListener("abort", () => resolve("applied"));
    }) });
    await vi.advanceTimersByTimeAsync(HANDLER_TIMEOUT_MS);
    expect([await run, rows[0].outcome]).toEqual([{ processed: 0, retried: 1, lost: 0 }, null]);
  });

  it("tries again when a handler returns no text", async () => {
    for (const nothing of [undefined, null, true]) {
      const { rows, store } = queue(["a"]);
      const report = await drainEvents({ store, deadline: soon(), handle: async () => nothing as unknown as string });
      expect([report, rows[0].outcome]).toEqual([{ processed: 0, retried: 1, lost: 0 }, null]);
    }
  });

  it("does not finish an event that another run has claimed since", async () => {
    const { rows, store } = queue(["a"]);
    const report = await drainEvents({ store, deadline: soon(), handle: async () => { rows[0].attempts += 1; return "applied"; } });
    expect([report, rows[0].outcome]).toEqual([{ processed: 0, retried: 0, lost: 1 }, null]);
  });

  it("starts nothing after the deadline and says that work may be left", async () => {
    const { rows, store } = queue(["a", "b"]);
    const handle = async () => { vi.setSystemTime(Date.now() + 60_000); return "applied"; };
    expect(await drainEvents({ store, handle, deadline: soon() })).toEqual({ processed: 1, retried: 0, lost: 0, incomplete: true });
    expect(rows[1].attempts).toBe(0);
  });

  it("stops when the store fails", async () => {
    const { store } = queue(["a", "b"]);
    const handle = vi.fn(async () => "applied");
    await expect(drainEvents({ store: { ...store, finish: async () => { throw new Error("down"); } }, handle, deadline: soon() })).rejects.toThrow("down");
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it("waits one minute, then twice as long each time, up to six hours", () => {
    expect([1, 2, 3, 9, 10, 5_000].map((n) => retryDelayMs(n) / 60_000)).toEqual([1, 2, 4, 256, 360, 360]);
  });
});

describe("GET|POST /api/jobs/billing-events", () => {
  const url = "https://app.test/api/jobs/billing-events";
  const hit = vi.fn(async () => ({ allowed: true, remaining: 1, resetAt: 0 }));
  beforeEach(() => {
    resetRateLimits(); hit.mockClear(); adminCalls.mockReset(); setRateLimitStore({ hit });
    for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "production"], ["CRON_SECRET", "cron-secret"]]) vi.stubEnv(k, v);
  });

  it("with membership off or in a preview tells the schedule so and everybody else 404, before any query", async () => {
    for (const [k, v] of [["MEMBERSHIP_ENABLED", ""], ["VERCEL_ENV", "preview"]]) {
      vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv(k, v);
      const scheduled = [await GET(cronReq(url, "GET", "cron-secret")), await POST(cronReq(url, "POST", "cron-secret"))];
      expect([scheduled.map((r) => r.status), await scheduled[0].json()]).toEqual([[200, 200], { on: false }]);
      expect([(await GET(cronReq(url, "GET"))).status, (await POST(cronReq(url, "POST", "wrong"))).status]).toEqual([404, 404]);
    }
    expect([hit.mock.calls, adminCalls.mock.calls]).toEqual([[], []]);
  });

  it("answers 401 without the job secret, before any query", async () => {
    for (const token of [undefined, "wrong"]) {
      expect([(await GET(cronReq(url, "GET", token))).status, (await POST(cronReq(url, "POST", token))).status]).toEqual([401, 401]);
    }
    expect([hit.mock.calls, adminCalls.mock.calls]).toEqual([[], []]);
  });

  it("claims nothing while a provider setting is missing", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const rpc = vi.fn((..._args: unknown[]) => ({ abortSignal: async () => ({ data: 0, error: null }) }));
    adminCalls.mockReturnValue({ rpc });
    for (const res of [await GET(cronReq(url, "GET", "cron-secret")), await POST(cronReq(url, "POST", "cron-secret"))]) {
      expect([res.status, res.headers.get("cache-control")]).toEqual([500, "no-store"]);
    }
    // Support replies need no provider, so each run still ends the ones that were never confirmed. Nothing else is read.
    expect([rpc.mock.calls, adminCalls.mock.calls.length]).toEqual([[["support_end_replies"], ["support_end_replies"]], 2]);
  });
});

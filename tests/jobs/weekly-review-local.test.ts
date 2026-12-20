import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inWeeklyReviewWindow, weekStartOf } from "@/lib/server/jobs";
import { jobRunsTable } from "../helpers/job-doubles";
import { cronReq, expectJson } from "../server/_helpers";
type Settings = { user_id: string; time_zone: string | null };
const state = vi.hoisted(() => ({ settings: [] as Settings[],
  jobRuns: [] as { job: string; user_id: string; run_key: string; status: string }[], delivered: new Set<string>() }));
let jobRuns = jobRunsTable();
const fakeAdmin = () => ({ from: (t: string) => {
  if (t !== "user_settings") { if (t !== "job_runs") throw new Error(`unexpected table ${t}`); return jobRuns.from(); }
  const c: Record<string, unknown> = { select: () => c, not: () => c, order: () => c,
    range: async (s: number, e: number) => ({ data: state.settings.slice(s, e + 1), error: null }) };
  return c;
} });
const writeWeeklyReview = vi.hoisted(() => vi.fn(async (_a: unknown, userId: string, weekStart: string) => {
  const key = `${userId}:${weekStart}`, duplicate = state.delivered.has(key); state.delivered.add(key);
  return { threadId: `thread-${userId}`, messageId: `message-${key}`, duplicate };
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => fakeAdmin() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/coach", () => ({ writeWeeklyReview }));
const { GET } = await import("@/app/api/jobs/weekly-review/route");
const SECRET = "cron-secret", ZERO = { ran: 0, skipped: 0, errors: 0 };
const run = async (at: string) => {
  vi.setSystemTime(new Date(at));
  return expectJson<{ ran: number; skipped: number; errors: number }>(
    await GET(cronReq("https://app.test/api/jobs/weekly-review", "GET", SECRET)), 200);
};
const reviewed = () => writeWeeklyReview.mock.calls.map((c) => [c[1], c[2]]);
const sweep = async (from: string, hours: number) => {
  const start = Date.parse(from); for (let h = 0; h < hours; h += 1) await run(new Date(start + h * 3_600_000).toISOString());
};
const resetRuns = () => { jobRuns = jobRunsTable(); state.jobRuns = jobRuns.rows; state.delivered.clear(); writeWeeklyReview.mockReset(); };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); resetRuns();
  for (const [k, v] of [["CRON_SECRET", SECRET], ["COACH_ENABLED", "1"], ["HEALTH_TZ", ""]]) vi.stubEnv(k, v);
  state.settings = [{ user_id: "denver", time_zone: "America/Denver" }, { user_id: "tokyo", time_zone: "Asia/Tokyo" }];
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
describe("weekly-review local window and hourly route", () => {
  it("opens only during local Sunday 18:00–18:59 (incl. half-hour offsets and Denver/Tokyo windows)", async () => {
    for (const [iso, tz, want] of [
      ["2026-10-12T00:00:00Z", "America/Denver", true], ["2026-10-12T00:59:59Z", "America/Denver", true],
      ["2026-10-11T23:59:59Z", "America/Denver", false], ["2026-10-12T01:00:00Z", "America/Denver", false],
      ["2026-10-12T00:00:00Z", "Asia/Tokyo", false], ["2026-10-10T18:30:00Z", "UTC", false],
      ["2026-10-11T12:30:00Z", "Asia/Kolkata", true], ["2026-10-11T11:30:00Z", "Asia/Kolkata", false],
    ] as [string, string, boolean][]) expect(inWeeklyReviewWindow(new Date(iso), tz)).toBe(want);
    for (const [at, r] of [["2026-10-11T23:30:00Z", 0], ["2026-10-12T00:30:00Z", 1],
      ["2026-10-12T01:30:00Z", 0], ["2026-10-11T09:30:00Z", 1]] as const) expect(await run(at)).toEqual({ ...ZERO, ran: r });
    expect(reviewed()).toEqual([["denver", "2026-10-05"], ["tokyo", "2026-10-05"]]);
    expect(weekStartOf(new Date("2026-10-11T09:30:00Z"), "Asia/Tokyo")).toBe("2026-10-05");
  });
  it("reaches every account once per week, falls back to UTC, and drains budget across catch-up hours", async () => {
    state.settings = [...state.settings, { user_id: "kathmandu", time_zone: "Asia/Kathmandu" }, { user_id: "no-zone", time_zone: null }];
    await sweep("2026-10-05T06:30:00Z", 7 * 24 + 11);
    expect(reviewed().sort()).toEqual([
      ["denver", "2026-10-05"], ["kathmandu", "2026-10-05"], ["no-zone", "2026-10-05"], ["tokyo", "2026-10-05"]]);
    resetRuns(); state.settings = [{ user_id: "no-zone", time_zone: null }]; await run("2026-10-11T18:30:00Z");
    expect(reviewed()).toEqual([["no-zone", "2026-10-05"]]);
    resetRuns(); state.settings = Array.from({ length: 6 }, (_, i) => ({ user_id: `denver-${i}`, time_zone: "America/Denver" }));
    writeWeeklyReview.mockImplementation(async (_a, userId, weekStart) => {
      vi.setSystemTime(Date.now() + 300_000);
      return { threadId: `thread-${userId}`, messageId: `${userId}:${weekStart}`, duplicate: false };
    });
    const first = await run("2026-10-12T00:30:00Z");
    expect(first).toMatchObject({ errors: 0, incomplete: true }); expect(first.ran).toBeGreaterThan(0); expect(first.ran).toBeLessThan(6);
    let total = first.ran;
    for (const at of ["01:30", "02:30", "03:30", "04:30", "05:30"]) {
      const next = await run(`2026-10-12T${at}:00Z`); expect(next).toMatchObject({ skipped: 0, errors: 0 }); total += next.ran;
    }
    expect([total, reviewed().map(([u]) => u).sort()]).toEqual([6, state.settings.map((s) => s.user_id).sort()]);
    expect(await run("2026-10-12T06:30:00Z")).toEqual(ZERO);
  });
  it("is idempotent, skips duplicates, retries once, honors stale running rows, and tracks DST", async () => {
    expect(await run("2026-10-12T00:30:00Z")).toMatchObject({ ran: 1 });
    expect(await run("2026-10-12T00:45:00Z")).toEqual({ ...ZERO, skipped: 1 });
    expect(writeWeeklyReview).toHaveBeenCalledTimes(1); state.jobRuns[0].status = "error";
    expect(await run("2026-10-12T00:40:00Z")).toEqual({ ...ZERO, skipped: 1 });
    resetRuns(); state.settings = [{ user_id: "denver", time_zone: "America/Denver" }];
    writeWeeklyReview.mockRejectedValue(new Error("save failed after generation"));
    for (const [at, want] of [["2026-10-12T00:30:00Z", { errors: 1 }], ["2026-10-12T00:45:00Z", { errors: 1 }],
      ["2026-10-12T01:30:00Z", ZERO], ["2026-10-12T02:30:00Z", ZERO]] as const) expect(await run(at)).toMatchObject(want);
    expect(writeWeeklyReview).toHaveBeenCalledTimes(2);
    resetRuns(); state.jobRuns.push({ job: "weekly-review-local", user_id: "denver", run_key: "2026-10-05",
      status: "running", started_at: "2026-10-11T00:00:00.000Z", finished_at: null, detail: null } as never);
    writeWeeklyReview.mockRejectedValue(new Error("save failed"));
    expect([await run("2026-10-12T01:30:00Z"), await run("2026-10-12T02:30:00Z")])
      .toEqual([expect.objectContaining({ errors: 1 }), ZERO]);
    expect([writeWeeklyReview.mock.calls.length, state.jobRuns.find((r) => r.run_key === "2026-10-05")?.status]).toEqual([1, "running"]);
    resetRuns();
    for (const [iso, want] of [["2026-10-26T00:30:00Z", true], ["2026-11-02T00:30:00Z", false],
      ["2026-11-02T01:30:00Z", true], ["2027-03-15T00:30:00Z", true], ["2027-03-14T23:30:00Z", false]] as const) {
      expect(inWeeklyReviewWindow(new Date(iso), "America/Denver")).toBe(want);
    }
    await sweep("2026-10-24T00:30:00Z", 17 * 24);
    expect(reviewed()).toEqual([["denver", "2026-10-19"], ["denver", "2026-10-26"], ["denver", "2026-11-02"]]);
    writeWeeklyReview.mockClear(); await sweep("2027-03-07T00:30:00Z", 14 * 24);
    expect(reviewed()).toEqual([["denver", "2027-03-01"], ["denver", "2027-03-08"]]);
  });
});

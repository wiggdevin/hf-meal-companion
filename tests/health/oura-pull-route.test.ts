import { beforeEach, describe, expect, it, vi } from "vitest";
import { pullTwoDays } from "@/lib/server/oura";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { jobRunsTable } from "../helpers/job-doubles";
import { dbOk, getReq, postReq } from "./_oura_harness";

vi.mock("@/lib/server/oura", () => ({ pullTwoDays: vi.fn() }));
const [insert, sources] = [vi.fn(), vi.fn()]; let jobRuns = jobRunsTable();
const sourceListing = () => {
  let after: string | null = null;
  const c = { eq: () => c, is: () => c, order: () => c, gt: (_k: string, v: string) => { after = v; return c; },
    range: () => (after === null ? sources() : dbOk([])) };
  return c;
};
const cursors = () => {
  const c = { select: () => c, eq: () => c, maybeSingle: () => dbOk(null), upsert: async () => ({ error: null }) };
  return c;
};
const lockTable = () => {
  const c = jobRuns.from() as Record<string, (...a: unknown[]) => unknown>, real = c.insert;
  c.insert = (r: unknown) => { insert(r); return real(r); }; return c;
};
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({
  from: (t: string) => t === "job_runs" ? lockTable() : t === "job_cursors" ? cursors() : { select: sourceListing },
}) }));
const { GET, POST } = await import("@/app/api/jobs/oura-pull/route");
const auth = (s?: string): Record<string, string> => (s ? { authorization: `Bearer ${s}` } : {});
const post = (s = "cron-secret") => POST(postReq("/api/jobs/oura-pull", undefined, auth(s)));
const get = (s?: string) => GET(getReq("/api/jobs/oura-pull", auth(s)));
const [ONE, RES] = [{ data: [{ id: "src-o", user_id: "user-1", oauth: "sealed" }], error: null }, { inserted: 4, updated: 0, skipped: 2 }];
const ROW = { user_id: "user-1", ...RES };

describe("POST/GET /api/jobs/oura-pull", () => {
  beforeEach(() => {
    resetRateLimits(); insert.mockClear(); jobRuns = jobRunsTable();
    vi.stubEnv("CRON_SECRET", "cron-secret"); vi.stubEnv("HEALTH_INGEST_ENABLED", "1");
    sources.mockResolvedValue(ONE); vi.mocked(pullTwoDays).mockReset().mockResolvedValue(RES);
  });
  it.each([["POST", "wrong"], ["GET", undefined], ["GET", "wrong"]] as const)("%s 401s bad secret (%s)", async (m, s) => {
    expect([(await (m === "POST" ? post(s) : get(s))).status, sources.mock.calls.length]).toEqual([401, 0]);
  });
  it("runs GET/POST, no-ops when disabled, 500s listing error, isolates, retries, and reclaims stale locks", async () => {
    expect((await post()).status).toBe(200);
    expect(insert.mock.calls[0][0]).toMatchObject({ job: "oura-pull", user_id: "user-1", status: "running" });
    expect(String((insert.mock.calls[0][0] as { run_key: string }).run_key)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    jobRuns = jobRunsTable();
    expect([(await get("cron-secret")).status, vi.mocked(pullTwoDays).mock.calls.length]).toEqual([200, 2]);
    vi.stubEnv("HEALTH_INGEST_ENABLED", "");
    const off = await post(); expect([off.status, await off.json()]).toEqual([200, { users: 0, sources: 0, results: [] }]);
    vi.stubEnv("HEALTH_INGEST_ENABLED", "1"); sources.mockResolvedValue({ data: null, error: { message: "timeout" } });
    expect((await post()).status).toBe(500);
    sources.mockResolvedValue(ONE); jobRuns = jobRunsTable();
    vi.mocked(pullTwoDays).mockRejectedValueOnce(new Error("Oura sleep failed with 500"));
    const errRes = await post();
    expect([errRes.status, (await errRes.json()).results[0].error]).toEqual([200, "Oura sleep failed with 500"]);
    jobRuns = jobRunsTable();
    sources.mockResolvedValue({ data: ["a", "b", "c"].map((u) => ({ id: `src-${u}`, user_id: u, oauth: "sealed" })), error: null });
    vi.mocked(pullTwoDays).mockImplementation(async (_a, s) => {
      if (s.user_id === "b") throw new Error("Oura 500"); return { inserted: 1, updated: 0, skipped: 0 };
    });
    const iso = await (await post()).json();
    expect([iso.sources, iso.results.filter((r: { error?: string }) => !r.error).map((r: { user_id: string }) => r.user_id).sort()])
      .toEqual([3, ["a", "c"]]);
    sources.mockResolvedValue(ONE); jobRuns = jobRunsTable();
    vi.mocked(pullTwoDays).mockReset().mockResolvedValue(RES).mockRejectedValueOnce(new Error("Oura 500"));
    expect((await (await post()).json()).results[0].error).toBe("Oura 500");
    expect(jobRuns.rows[0]).toMatchObject({ job: "oura-pull", user_id: "user-1", status: "error" });
    expect((await (await post()).json()).results).toEqual([ROW]);
    expect([jobRuns.rows[0].status, (await (await post()).json()).results, vi.mocked(pullTwoDays).mock.calls.length])
      .toEqual(["ok", [], 2]);
    jobRuns = jobRunsTable([{ job: "oura-pull", user_id: "user-1", run_key: new Date().toISOString().slice(0, 10),
      status: "running", started_at: new Date(Date.now() - 60 * 60_000).toISOString() }]);
    expect((await (await post()).json()).results).toEqual([ROW]);
  });
});

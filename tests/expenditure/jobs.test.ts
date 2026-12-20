import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jobRunsTable, keysetListing, noCursors } from "../helpers/job-doubles";
import { proposed } from "./_fixtures";

const enforceRateLimit = vi.fn(), proposalRpc = vi.fn(), runEstimate = vi.fn(), timeZoneFor = vi.fn();
const mergedDays = vi.fn(async () => []), buildProposal = vi.fn(), activeProfile = vi.fn(), readTargetEligibility = vi.fn();
const admin = { from: vi.fn(), rpc: (name: string, args: unknown) => (name === "claim_job_cursor"
  ? Promise.resolve({ data: null, error: { message: "no pass store in this double" } }) : proposalRpc(name, args)) };
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: (...a: unknown[]) => enforceRateLimit(...a) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => admin }));
vi.mock("@/lib/server/expenditure", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/expenditure")>("@/lib/server/expenditure")),
  runEstimate: (...a: unknown[]) => runEstimate(...a), timeZoneFor: (...a: unknown[]) => timeZoneFor(...a),
}));
vi.mock("@/lib/server/health-daily", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/health-daily")>("@/lib/server/health-daily")),
  weighInsKg: vi.fn(async () => []), mergedDays,
}));
vi.mock("@/lib/proposal", () => ({ buildProposal: (...a: unknown[]) => buildProposal(...a) }));
vi.mock("@/lib/server/targets", () => ({ activeProfile: (...a: unknown[]) => activeProfile(...a) }));
vi.mock("@/lib/server/target-eligibility", () => ({ readTargetEligibility: (...a: unknown[]) => readTargetEligibility(...a) }));
const { GET: weeklyProposalGET, POST: weeklyProposalPOST } = await import("@/app/api/jobs/weekly-proposal/route");
const { GET, POST } = await import("@/app/api/jobs/estimate/route");
const { mondayOf, takeLock } = await import("@/lib/server/jobs");

const updateChain = (): Record<string, unknown> => {
  const c: Record<string, unknown> = {};
  return Object.assign(c, { eq: () => c, or: () => c, select: () => c,
    then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r) });
};
const lockOk = () => ({ insert: () => ({ select: async () => ({ data: [{}], error: null }) }),
  update: () => updateChain(), select: () => ({ eq: async () => ({ data: [{ user_id: "u1" }], error: null }) }) });
const lockHeld = () => ({ ...lockOk(), insert: () => ({ select: async () => ({ data: null, error: { code: "23505" } }) }),
  select: () => ({ match: async () => ({ data: [{ status: "ok" }], error: null }) }) });
const req = (path: string, method: "GET" | "POST", secret?: string, body?: unknown) => new Request(`https://x.test${path}`, {
  method, headers: { ...(secret ? { authorization: `Bearer ${secret}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}) });
const estReq = (m: "GET" | "POST", s?: string) => req("/api/jobs/estimate", m, s);
const propReq = (m: "GET" | "POST", s?: string, b?: unknown) => req("/api/jobs/weekly-proposal", m, s, b);
const callEst = (s = "s3cret") => POST(estReq("POST", s));
const callProp = (s = "s3cret", b?: unknown) => weeklyProposalPOST(propReq("POST", s, b));
let zones: Record<string, string | null> = {};
const jobFrom = (users = ["u1"], lock: () => unknown = lockOk, zoneErr = false) => (t: string) =>
  t === "user_settings" ? { select: () => ({ not: () => keysetListing({ data: users.map((user_id) => ({ user_id })), error: null }),
    eq: (_k: string, user: string) => ({ maybeSingle: async () => zoneErr ? { data: null, error: { message: "timeout" } }
      : { data: { time_zone: user in zones ? zones[user] : "America/Denver" }, error: null } }) }) }
    : t === "job_cursors" ? noCursors() : t === "expenditure_estimates" ? { select: () => ({ eq: () => ({ eq: () => ({
      maybeSingle: async () => ({ data: { id: "est-1" }, error: null }) }) }) }) } : lock();
const estCall = (u: string, d: string, timeZone: string) =>
  expect(runEstimate).toHaveBeenCalledWith(admin, u, d, expect.objectContaining({ timeZone }));

beforeEach(() => {
  zones = {}; process.env.CRON_SECRET = "s3cret"; process.env.ESTIMATOR_ENABLED = "1";
  enforceRateLimit.mockReset().mockResolvedValue(undefined);
  runEstimate.mockReset().mockResolvedValue({ status: "estimating", tdeeKcal: 2200 });
  timeZoneFor.mockReset().mockResolvedValue("America/Denver"); mergedDays.mockClear();
  readTargetEligibility.mockReset().mockResolvedValue({ holds: [], minor: false });
  activeProfile.mockReset().mockResolvedValue({ id: "rev-1", kcal_train: 2200, kcal_rest: 2000 });
  buildProposal.mockReset().mockReturnValue({ kind: "proposal", proposed: proposed({ kcalTrain: 2210, kcalRest: 2010,
    proteinG: 150, fatG: 60, carbG: 200, deltaKcalTrain: 10, deltaKcalRest: 10 }) });
  proposalRpc.mockReset().mockResolvedValue({ data: "proposal-id-1", error: null });
  admin.from.mockReset().mockImplementation(jobFrom());
});

describe("estimate, weekly-proposal, takeLock and account-day jobs", () => {
  it("estimate guards secret/rate limit, matches GET/POST, skips locks, counts errors, 503s, checks TZ & mondayOf", async () => {
    expect([(await callEst("wrong")).status, enforceRateLimit.mock.calls.length]).toEqual([401, 0]);
    const post = await callEst();
    expect(enforceRateLimit).toHaveBeenCalledWith("jobs:estimate", 10, 3600);
    expect([post.status, (await GET(estReq("GET", "s3cret"))).status, runEstimate.mock.calls.length]).toEqual([200, 200, 2]);
    expect(runEstimate).toHaveBeenCalledWith(admin, "u1", expect.any(String),
      { weighIns: expect.any(Function), activityDays: expect.any(Function), timeZone: "America/Denver" });
    await expect(post.json()).resolves.toEqual({ ran: 1, skipped: 0, errors: 0 });
    runEstimate.mockClear();
    for (const s of [undefined, "wrong"]) expect((await GET(estReq("GET", s))).status).toBe(401);
    expect(runEstimate).not.toHaveBeenCalled();
    admin.from.mockImplementation(jobFrom(["u1"], lockHeld));
    await expect((await callEst()).json()).resolves.toEqual({ ran: 0, skipped: 1, errors: 0 });
    expect(runEstimate).not.toHaveBeenCalled();
    admin.from.mockImplementation(jobFrom()); runEstimate.mockRejectedValueOnce(new Error("boom"));
    await expect((await callEst()).json()).resolves.toEqual({ ran: 0, skipped: 0, errors: 1, incomplete: true });
    delete process.env.ESTIMATOR_ENABLED; expect((await callEst()).status).toBe(503);
    process.env.ESTIMATOR_ENABLED = "1"; runEstimate.mockReset().mockResolvedValue({ status: "estimating", tdeeKcal: 2200 });
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-20T05:30:00Z"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await callEst(); estCall("u1", "2026-09-19", "America/Denver"); runEstimate.mockClear();
      zones = { "u-bad": "Not/A_Time_Zone" }; admin.from.mockImplementation(jobFrom(["u-bad", "u-good"]));
      await expect((await callEst()).json()).resolves.toEqual({ ran: 2, skipped: 0, errors: 0 });
      estCall("u-bad", "2026-09-20", "UTC"); estCall("u-good", "2026-09-19", "America/Denver");
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("estimate job"));
    } finally { vi.useRealTimers(); warn.mockRestore(); }
    expect([mondayOf("2026-09-13"), mondayOf("2026-09-14")]).toEqual(["2026-09-07", "2026-09-14"]);
  });

  it("weekly-proposal checks auth, G1 holds/minors, GET/POST, RPC retry/null, weekStart and takeLock reclaim", async () => {
    zones = { u1: null };
    for (const s of [undefined, "wrong"]) expect((await weeklyProposalGET(propReq("GET", s))).status).toBe(401);
    expect(runEstimate).not.toHaveBeenCalled();
    activeProfile.mockResolvedValue({ kcal_train: 2200, kcal_rest: 2000, goal_rate_bp_week: -50 });
    await callProp();
    expect(buildProposal.mock.calls.at(-1)?.[0]).toMatchObject({ active: { goal_rate_bp_week: -50 } });
    readTargetEligibility.mockResolvedValue({ holds: ["pregnancy"], minor: false });
    await callProp("s3cret", { weekStart: "2026-09-07" });
    expect(buildProposal.mock.calls.at(-1)?.[0]).toMatchObject({ active: { goal_rate_bp_week: 0 } });
    const count = buildProposal.mock.calls.length;
    readTargetEligibility.mockResolvedValue({ holds: [], minor: true });
    await callProp("s3cret", { weekStart: "2026-09-14" });
    activeProfile.mockResolvedValue({ kcal_train: 2000, kcal_rest: 2000, goal_rate_bp_week: 0 });
    await callProp();
    expect(buildProposal.mock.calls.length).toBe(count);
    readTargetEligibility.mockResolvedValue({ holds: [], minor: false });
    activeProfile.mockResolvedValue({ id: "rev-1", kcal_train: 2200, kcal_rest: 2000 });
    runEstimate.mockClear(); proposalRpc.mockClear();
    expect([(await callProp()).status, (await weeklyProposalGET(propReq("GET", "s3cret"))).status,
      runEstimate.mock.calls.length, proposalRpc.mock.calls.length]).toEqual([200, 200, 2, 2]);
    expect(proposalRpc).toHaveBeenCalledWith("write_target_proposal", expect.objectContaining({
      p_user_id: "u1", p_based_on_estimate_id: "est-1", p_base_target_profile_id: "rev-1" }));
    proposalRpc.mockResolvedValueOnce({ data: null, error: null });
    await expect((await callProp()).json()).resolves.toMatchObject({ ran: 1, errors: 0 });
    expect(admin.from).not.toHaveBeenCalledWith("target_proposals");
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-14T15:00:00Z"));
    try {
      expect((await callProp("s3cret", { weekStart: "2026-09-07" })).status).toBe(200);
      expect(proposalRpc).toHaveBeenCalledWith("write_target_proposal", expect.objectContaining({ p_week_start: "2026-09-07" }));
    } finally { vi.useRealTimers(); }

    const base = { job: "weekly-proposal", user_id: "u1", run_key: "2026-09-14" };
    const abandoned = new Date(Date.now() - 3_600_000).toISOString();
    const live = jobRunsTable([{ ...base, status: "running", started_at: new Date().toISOString() }]);
    const err = jobRunsTable([{ ...base, status: "error", started_at: new Date().toISOString(),
      finished_at: new Date().toISOString(), detail: { message: "boom" } }]);
    const stale = jobRunsTable([{ ...base, status: "running", started_at: abandoned }]);
    expect([await takeLock(({ from: live.from }) as never, base.job, base.user_id, base.run_key),
      await takeLock(({ from: err.from }) as never, base.job, base.user_id, base.run_key),
      await takeLock(({ from: stale.from }) as never, base.job, base.user_id, base.run_key),
      err.rows[0].status, stale.rows[0].status]).toEqual([false, true, true, "running", "running"]);
    expect(new Date(stale.rows[0].started_at).getTime()).toBeGreaterThan(new Date(abandoned).getTime());
  });
});

describe("job account day (t24b probe) and failed zone read (A118)", () => {
  beforeEach(() => {
    zones = { u1: null }; vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-05T01:00:00Z")); vi.stubEnv("HEALTH_TZ", "America/Denver");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    activeProfile.mockImplementation(async (_c: unknown, _u: string, date: string) =>
      ({ id: date >= "2026-10-05" ? "oct5" : "oct4", kcal_train: 2200, kcal_rest: 2000 }));
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("dates estimate/weekly-proposal on Oct 5 UTC (logged) and skips lock on zone error", async () => {
    expect((await callEst()).status).toBe(200);
    estCall("u1", "2026-10-05", "UTC");
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("estimate job"));
    expect((await callProp()).status).toBe(200);
    expect(activeProfile).toHaveBeenCalledWith(admin, "u1", "2026-10-05");
    estCall("u1", "2026-10-05", "UTC");
    expect(buildProposal).toHaveBeenCalledWith(expect.objectContaining({ active: expect.objectContaining({ id: "oct5" }) }));
    expect(proposalRpc).toHaveBeenCalledWith("write_target_proposal", expect.objectContaining({ p_week_start: "2026-09-28" }));
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("weekly-proposal job"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const invoke of [() => callEst(), () => callProp()]) {
      runEstimate.mockClear(); admin.from.mockReset().mockImplementation(jobFrom(["u1"], lockOk, true));
      expect((await invoke()).status).toBe(200);
      expect(runEstimate).not.toHaveBeenCalled();
      expect(admin.from).not.toHaveBeenCalledWith("job_runs");
      expect(console.error).toHaveBeenCalled();
    }
  });
});

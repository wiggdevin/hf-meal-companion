import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jobRunsTable, keysetListing, passStore } from "../helpers/job-doubles";
import { cronReq, expectJson } from "../server/_helpers";
const runEstimate = vi.fn(), zoneOf: Record<string, string> = {}, proposals: { user: string; week: string }[] = [];
let owners = ["u1", "u2"], store = passStore(), jobRuns = jobRunsTable();
const admin = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    if (name === "claim_job_cursor") return store.claim(args as never);
    proposals.push({ user: String(args.p_user_id), week: String(args.p_week_start) });
    return { data: `proposal-${proposals.length}`, error: null };
  },
  from: (t: string) => t === "job_cursors" ? store.table() : t === "job_runs" ? jobRuns.from()
    : t === "user_settings" ? { select: () => ({
      not: () => keysetListing(() => ({ data: owners.map((user_id) => ({ user_id })), error: null })),
      eq: () => ({ maybeSingle: async () => ({ data: { time_zone: "America/Noronha" }, error: null }) }) }) }
    : t === "expenditure_estimates" ? { select: () => ({ eq: () => ({ eq: () => ({
      maybeSingle: async () => ({ data: { id: "est-1" }, error: null }) }) }) }) }
    : (() => { throw new Error(`unexpected table ${t}`); })(),
};
vi.mock("@/lib/server/target-eligibility", () => ({ readTargetEligibility: async () => ({ holds: [], minor: false }) }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: async () => undefined }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => admin }));
vi.mock("@/lib/server/expenditure", async (o) => ({ ...(await o<typeof import("@/lib/server/expenditure")>()),
  runEstimate: (...a: unknown[]) => runEstimate(...a),
  timeZoneFor: async (_a: unknown, u: string) => zoneOf[u] ?? "America/Noronha", upsertEstimate: async () => undefined }));
vi.mock("@/lib/server/health-daily", () => ({ weighInsKg: vi.fn(async () => []), mergedDays: vi.fn(async () => []) }));
vi.mock("@/lib/server/targets", () => ({ activeProfile: async () => ({ kcal_train: 2200, kcal_rest: 2000 }) }));
vi.mock("@/lib/proposal", () => ({ buildProposal: () => ({ kind: "proposal", proposed: {
  kcalTrain: 2210, kcalRest: 2010, proteinG: 150, fatG: 60, carbG: 200,
  deltaKcalTrain: 10, deltaKcalRest: 10, raisedToFloor: false } }) }));
const { GET } = await import("@/app/api/jobs/weekly-proposal/route");
const { weekJustEnding } = await import("@/lib/server/jobs");
const ZONES = ["UTC", "Europe/London", "Pacific/Kiritimati", "Pacific/Pago_Pago", "America/Noronha", "America/Los_Angeles"];
const FIRES = ["2026-10-12T01:00:00Z", "2026-10-12T02:00:00Z", "2026-10-12T03:00:00Z"];
const fire = async (at: string) => {
  vi.setSystemTime(new Date(at));
  return expectJson(await GET(cronReq("https://x.test/api/jobs/weekly-proposal", "GET", "s3cret")), 200);
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.stubEnv("CRON_SECRET", "s3cret"); vi.stubEnv("ESTIMATOR_ENABLED", "1");
  vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined);
  store = passStore(); jobRuns = jobRunsTable(); proposals.length = 0; owners = ["u1", "u2"];
  for (const key of Object.keys(zoneOf)) delete zoneOf[key];
  runEstimate.mockReset().mockResolvedValue({ status: "estimating", tdeeKcal: 2200 });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
describe("weekly-proposal pass across its Monday fires", () => {
  it("pins retried accounts to the pass start week and handles weekJustEnding boundaries", async () => {
    let u2Failures = 1;
    runEstimate.mockImplementation(async (_a: unknown, user: string) => {
      if (user === "u2" && u2Failures-- > 0) throw new Error("estimate failed");
      return { status: "estimating", tdeeKcal: 2200 };
    });
    expect(await fire(FIRES[0])).toMatchObject({ ran: 1, errors: 1, incomplete: true });
    expect(await fire(FIRES[1])).toEqual({ ran: 1, skipped: 0, errors: 0 });
    expect(proposals).toEqual([{ user: "u1", week: "2026-10-05" }, { user: "u2", week: "2026-10-05" }]);
    expect(await fire(FIRES[2])).toEqual({ ran: 0, skipped: 0, errors: 0 });
    expect(runEstimate).toHaveBeenCalledTimes(3);
    for (const z of ZONES) for (const at of FIRES) expect(weekJustEnding(z, new Date(at))).toBe("2026-10-05");
    expect(weekJustEnding("Europe/London", new Date("2026-10-12T01:00:00Z"))).toBe("2026-10-05");
    expect(weekJustEnding("America/Los_Angeles", new Date("2026-10-12T01:00:00Z"))).toBe("2026-10-05");
    expect(weekJustEnding("UTC", new Date("2026-10-18T12:00:00Z"))).toBe("2026-10-12");
  });
  it("gives every zone 2026-10-05 when every account fails once on the first fire", async () => {
    owners = ZONES.map((_, i) => `z${i}`); ZONES.forEach((z, i) => { zoneOf[`z${i}`] = z; });
    const failedOnce = new Set<string>();
    runEstimate.mockImplementation(async (_a: unknown, user: string) => {
      if (!failedOnce.has(user)) { failedOnce.add(user); throw new Error("first fire fails"); }
      return { status: "estimating", tdeeKcal: 2200 };
    });
    for (const at of FIRES) await fire(at);
    expect(proposals.map((p) => p.week)).toEqual(ZONES.map(() => "2026-10-05"));
    expect(proposals.map((p) => p.user).sort()).toEqual([...owners].sort());
  });
});

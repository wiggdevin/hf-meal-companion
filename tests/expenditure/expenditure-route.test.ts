import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn(), enforceRateLimit = vi.fn(), latestEstimate = vi.fn(), weightTrendSeries = vi.fn();
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: (req: Request) => requireUser(req),
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: (...a: unknown[]) => enforceRateLimit(...a) }));
vi.mock("@/lib/server/expenditure", () => ({
  latestEstimate: (...a: unknown[]) => latestEstimate(...a),
  weightTrendSeries: (...a: unknown[]) => weightTrendSeries(...a),
}));
const { GET } = await import("@/app/api/expenditure/route");
const { HttpError } = await import("@/lib/server/auth");
const call = () => GET(new Request("https://x.test/api/expenditure"));
beforeEach(() => {
  enforceRateLimit.mockReset().mockResolvedValue(undefined);
  requireUser.mockReset().mockResolvedValue({ userId: "u1", client: {} });
  latestEstimate.mockReset().mockResolvedValue({ status: "burn_in", tdeeKcal: null });
  weightTrendSeries.mockReset().mockResolvedValue([]);
});
describe("GET /api/expenditure", () => {
  it("401s without a session and rate-limits 60/min keyed by user after identity", async () => {
    requireUser.mockRejectedValueOnce(new HttpError(401, "unauthorized"));
    expect((await call()).status).toBe(401);
    await call();
    expect(enforceRateLimit).toHaveBeenCalledWith("expenditure:user:u1", 60, 60);
  });
  it.each([
    ["burn_in with nulls rather than 404", [], { status: "burn_in", tdeeKcal: null }],
    ["dated weight-trend series for user", [57.9, null, 57.6], { weightTrendSeriesKg: [57.9, null, 57.6] }],
    ["empty series when no rows exist", [], { weightTrendSeriesKg: [] }],
  ])("returns 200 %s", async (_n, series, expected) => {
    weightTrendSeries.mockResolvedValue(series);
    const res = await call();
    expect(res.status).toBe(200);
    expect(weightTrendSeries).toHaveBeenCalledWith({}, "u1");
    await expect(res.json()).resolves.toMatchObject(expected);
  });
});

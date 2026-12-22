import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HEALTH_TOOL_SCOPES, registerHealthTools } from "@/lib/mcp/health-tools";
import { requireUser } from "@/lib/server/auth";
import { listSources, mergedDays } from "@/lib/server/health-daily";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { listSessions } from "@/lib/server/training-sessions";
import { fakeMcpServer, mergedDayRow } from "./_daily_harness";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/health-daily", () => ({ mergedDays: vi.fn(), listSources: vi.fn() }));
vi.mock("@/lib/server/training-sessions", () => ({ listSessions: vi.fn() }));

const { GET } = await import("@/app/api/health/daily/route");
const get = (q: string) => GET(new Request(`https://app.test/api/health/daily${q}`));
const Q = "?from=2026-09-15&to=2026-09-15";
const WATCH_DAY = mergedDayRow({ sources: ["Apple Watch"] });
const SRC = { id: "src-1", kind: "health_auto_export", device_label: "HAE",
  last_received_at: "2026-09-15T10:30:00Z", revoked: false };
const setup = () => {
  const ctx = fakeMcpServer();
  registerHealthTools(ctx.server, { userId: "user-1", admin: {} as never });
  return ctx;
};
const j = (out: { content: { text: string }[] }) => JSON.parse(out.content[0].text);

describe("GET /api/health/daily", () => {
  beforeEach(() => {
    resetRateLimits();
    vi.stubEnv("HEALTH_INGEST_ENABLED", "1");
    vi.mocked(requireUser).mockReset().mockResolvedValue({ userId: "user-1", client: {} as never });
    vi.mocked(mergedDays).mockReset().mockResolvedValue([WATCH_DAY]);
    vi.mocked(listSources).mockReset().mockResolvedValue([SRC]);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("keeps exact bed and wake times on the server", async () => {
    vi.mocked(mergedDays).mockResolvedValue([{ ...WATCH_DAY, sleeps: [{ minutes: 420, start: "2026-09-15T04:00:00Z", end: "2026-09-15T11:00:00Z", kind: "oura" }] }]);
    expect(await (await get(Q)).json()).toEqual({ days: [WATCH_DAY], sources: [SRC] });
  });
  it("503s when flag unset, 401s without session, and returns user-1 days/unrounded RHR+HRV", async () => {
    vi.stubEnv("HEALTH_INGEST_ENABLED", "");
    expect((await get(Q)).status).toBe(503);
    vi.stubEnv("HEALTH_INGEST_ENABLED", "1");
    const { HttpError } = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
    vi.mocked(requireUser).mockRejectedValueOnce(new HttpError(401, "unauthorized"));
    expect((await get(Q)).status).toBe(401);
    const res = await get(Q);
    expect([res.status, await res.json(), vi.mocked(mergedDays).mock.calls[0][1]])
      .toEqual([200, { days: [WATCH_DAY], sources: [SRC] }, "user-1"]);
    vi.mocked(mergedDays).mockResolvedValueOnce([mergedDayRow({ resting_heart_rate: 47.4, hrv_sdnn: 45.375 })]);
    const body = await (await get(Q)).json() as { days: { resting_heart_rate: number; hrv_sdnn: number }[] };
    expect([body.days[0].resting_heart_rate, body.days[0].hrv_sdnn]).toEqual([47.4, 45.375]);
  });

  it.each(["?from=nope&to=2026-09-15", "?from=2026-09-15&to=2026-09-01", "?from=2026-01-01&to=2026-09-15",
    "?from=2026-13-45&to=2026-09-15", "?from=2026-02-31&to=2026-03-01",
  ])("400s %s without calling mergedDays", async (q) => {
    expect((await get(q)).status).toBe(400);
    expect(vi.mocked(mergedDays)).not.toHaveBeenCalled();
  });
});

describe("registerHealthTools", () => {
  beforeEach(() => vi.mocked(mergedDays).mockReset());

  it("registers seven tools, scopes get_body_data to token user, rejects >90d, and keeps fractional RHR/HRV", async () => {
    const { tools, tool } = setup();
    expect(tools.map((t) => t.name)).toEqual(["get_body_data", "list_training_sessions", "get_workouts",
      "get_sleep", "get_dynamic_nutrition", "log_workout", "log_sleep"]);
    expect(HEALTH_TOOL_SCOPES).toEqual({ get_body_data: "read", list_training_sessions: "health:read",
      get_workouts: "health:read", get_sleep: "health:read", get_dynamic_nutrition: "health:read",
      log_workout: "health:write", log_sleep: "health:write" });
    const body = tool("get_body_data");
    vi.mocked(mergedDays).mockResolvedValueOnce([mergedDayRow({ sleeps: [{ minutes: 444, start: "2026-09-15T03:00:00Z", end: "2026-09-15T10:24:00Z", kind: "oura" }] })]);
    const out = await body.run({ from: "2026-09-15", to: "2026-09-15", user_id: "someone-else" });
    expect([vi.mocked(mergedDays).mock.calls[0][1], j(out)[0].sleep_minutes, j(out)[0].readiness_score])
      .toEqual(["user-1", 444, 78]);
    expect(j(out)[0]).not.toHaveProperty("sleeps");
    const wide = await body.run({ from: "2026-01-01", to: "2026-09-15" });
    expect([wide.isError, wide.content[0].text]).toEqual([true, expect.stringMatching(/90 days/)]);
    vi.mocked(mergedDays).mockResolvedValueOnce([mergedDayRow({ resting_heart_rate: 47.4, hrv_sdnn: 45.375 })]);
    expect(j(await body.run({ from: "2026-09-15", to: "2026-09-15" }))[0])
      .toMatchObject({ resting_heart_rate: 47.4, hrv_sdnn: 45.375 });
  });

  it.each([["2026-02-30", "2026-03-05"], ["2026-13-01", "2026-13-05"],
    ["2026-04-31", "2026-05-02"], ["2026-03-01", "2026-02-29"],
  ])("rejects impossible date %s..%s and accepts leap day", async (from, to) => {
    const body = setup().tool("get_body_data");
    expect(() => body.config.inputSchema.parse({ from, to })).toThrow();
    expect((await body.run({ from, to })).content[0].text).toMatch(/real calendar dates/);
    expect(mergedDays).not.toHaveBeenCalled();
    expect(() => body.config.inputSchema.parse({ from: "2028-02-29", to: "2028-03-01" })).not.toThrow();
  });

  it("sanitizes DB errors, rejects invalid tz, enforces JG-005, and scopes list_training_sessions", async () => {
    const { tool } = setup();
    vi.mocked(mergedDays).mockRejectedValueOnce(new Error('relation "secret_internal_table" violates constraint'));
    const dbErr = await tool("get_body_data").run({ from: "2026-09-15", to: "2026-09-15" });
    expect([dbErr.isError, j(dbErr)]).toEqual([true, { error: "unavailable" }]);
    expect(dbErr.content[0].text).not.toContain("secret_internal_table");
    const workout = tool("log_workout");
    const badW = await workout.run({ requestId: "req-1", modality: "strength",
      start: "2026-09-15T17:00:00Z", end: "2026-09-15T17:45:00Z", tz: "NotAZone" });
    const badS = await tool("log_sleep").run({ requestId: "req-1",
      start: "2026-09-15T23:00:00Z", end: "2026-09-16T06:30:00Z", tz: "NotAZone" });
    expect([badW.isError, j(badW).error, badS.isError, j(badS).error])
      .toEqual([true, "invalid_arguments", true, "invalid_arguments"]);
    expect(workout.config.description).toMatch(/required requestId/i);
    expect(workout.config.description).not.toMatch(/requestId is optional/i);
    const missing = { modality: "strength", start: "2026-09-15T17:00:00Z", end: "2026-09-15T17:45:00Z" };
    expect(() => workout.config.inputSchema.parse(missing)).toThrow();
    const direct = await workout.run(missing);
    expect([direct.isError, j(direct).error]).toEqual([true, "invalid_arguments"]);

    vi.mocked(listSessions).mockResolvedValueOnce({ active: null, unreadable: null, recent: [
      { id: "11111111-1111-4111-8111-111111111111", kind: "lift", title: "Legs",
        startedAt: "2027-03-10T10:00:00.000Z", endedAt: "2027-03-10T10:45:00.000Z", tz: "UTC" },
      { id: "22222222-2222-4222-8222-222222222222", kind: "run", title: null,
        startedAt: "2027-03-09T10:00:00.000Z", endedAt: "2027-03-09T10:30:00.000Z", tz: "UTC" },
    ] });
    const list = tool("list_training_sessions");
    const out = await list.run({ limit: 1, user_id: "someone-else" });
    expect([out.isError, vi.mocked(listSessions).mock.calls[0][1]]).toEqual([undefined, "user-1"]);
    expect(j(out)).toMatchObject({ active: null, unreadable: null,
      recent: [{ id: "11111111-1111-4111-8111-111111111111", kind: "lift", title: "Legs" }] });
    expect(j(await list.run({ limit: 50 })).error).toBe("invalid_arguments");
    vi.mocked(listSessions).mockRejectedValueOnce(new Error('relation "training_sessions" failed'));
    const err = await list.run({});
    expect([err.isError, j(err)]).toEqual([true, { error: "unavailable" }]);
    expect(err.content[0].text).not.toContain("training_sessions");
  });
});

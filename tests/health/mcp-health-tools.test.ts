import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HEALTH_TOOL_SCOPES, registerHealthTools } from "@/lib/mcp/health-tools";
import type { Workout } from "@/lib/health/workouts";
import { requireUser } from "@/lib/server/auth";
import { listSources, mergedDays } from "@/lib/server/health-daily";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { listManualSleep } from "@/lib/server/workouts";
import { listSessions } from "@/lib/server/training-sessions";
import { callMcpTool, fakeClient, workoutRow } from "@/tests/fixtures/jados-health";
import { fakeMcpServer, mergedDayRow } from "./_daily_harness";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/health-daily", () => ({ mergedDays: vi.fn(), listSources: vi.fn() }));
vi.mock("@/lib/server/workouts", async (orig) => ({ ...(await orig<typeof import("@/lib/server/workouts")>()), listManualSleep: vi.fn() }));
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

  it("tells the shell only whether this account has an active Oura source", async () => {
    vi.mocked(listSources).mockResolvedValueOnce([{ ...SRC, kind: "oura", revoked: true }]);
    expect(await (await get("?ouraLinked=1")).json()).toEqual({ linked: false });
    vi.mocked(listSources).mockResolvedValueOnce([{ ...SRC, kind: "oura" }]);
    const result = await get("?ouraLinked=1");
    expect(result.headers.get("Cache-Control")).toContain("no-store");
    expect(await result.json()).toEqual({ linked: true });
    expect(mergedDays).not.toHaveBeenCalled();
  });
  it("keeps exact bed and wake times on the server", async () => {
    vi.mocked(mergedDays).mockResolvedValue([{ ...WATCH_DAY, sleeps: [{ minutes: 420, start: "2026-09-15T04:00:00Z", end: "2026-09-15T11:00:00Z", kind: "oura" }] }]);
    expect(await (await get(Q)).json()).toEqual({ days: [WATCH_DAY], sources: [SRC] });
  });
  it("files sleep by wake date only when requested and keeps private notes, times and adjacent dates out", async () => {
    vi.mocked(mergedDays).mockResolvedValue([mergedDayRow({ local_date: "2026-09-14" }), WATCH_DAY]);
    vi.mocked(listManualSleep).mockResolvedValue([{
      id: "sleep", start: "2026-09-14T22:00Z", end: "2026-09-15T05:00Z", localDate: "2026-09-14",
      savedAt: "2026-09-15T06:00Z", minutes: 420, quality: 4, notes: "private", rev: 1,
    }]);
    expect((await get(Q + "&recovery=1&tz=bad")).status).toBe(400);
    const response = await get(Q + "&recovery=1&tz=UTC");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    const body = await response.json();
    expect(body.days).toHaveLength(1);
    expect(body.days[0]).toMatchObject({ ...WATCH_DAY, morning: { minutes: 420, sleepSource: "manual" } });
    expect(JSON.stringify(body)).not.toMatch(/private|T05:00|T22:00/);
    expect(vi.mocked(listManualSleep).mock.calls[0][1]).toBe("user-1");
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
    vi.mocked(mergedDays).mockResolvedValueOnce([mergedDayRow({ detail: { spo2: 98, stressSummary: "stressful" }, sleeps: [{ minutes: 444, start: "2026-09-15T03:00:00Z", end: "2026-09-15T10:24:00Z", kind: "oura" }] })]);
    const out = await body.run({ from: "2026-09-15", to: "2026-09-15", user_id: "someone-else" });
    expect([vi.mocked(mergedDays).mock.calls[0][1], j(out)[0].sleep_minutes, j(out)[0].readiness_score])
      .toEqual(["user-1", 444, 78]);
    expect(j(out)[0]).not.toHaveProperty("sleeps");
    expect(j(out)[0]).not.toHaveProperty("detail");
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

  it("get_workouts gives a synced session and its hand-logged copy as one workout, with what only the copy knows", async () => {
    const at = (time: string) => `2027-03-10T${time}:00.000Z`;
    const watch = (id: string, from: string, to: string, over = {}) => workoutRow({ id, start_time: at(from), end_time: at(to), source_id: "s", active_kcal: 320, health_sources: { kind: "apple_healthkit" }, ...over });
    const hand = (id: string, from: string, to: string, over = {}) => workoutRow({ id, start_time: at(from), end_time: at(to), rpe: 7, ...over });
    const listed = async (...rows: unknown[]) => {
      const { client } = fakeClient((table) => ({ data: table === "health_workouts" ? rows : [], error: null }));
      const out = await callMcpTool(client, "get_workouts", { from: "2027-03-10", to: "2027-03-10" });
      return (JSON.parse(out.content[0].text) as { workouts: Workout[] }).workouts.map((w) => [w.id, w.rpe, w.activeKcal, w.distanceM, w.title, w.notes]);
    };
    const copy = hand("copy", "18:02", "18:58", { active_kcal: 340, distance_m: 24000, title: "Legs", notes: "Left knee sore" }), session = watch("watch", "18:00", "19:00");
    expect(await listed(session, copy)).toEqual([["watch", 7, 320, 24000, "Legs", "Left knee sore"]]);
    expect(await listed(session, hand("copy", "18:02", "18:58"))).toEqual([["watch", 7, 320, null, null, null]]);
    // The session keeps its own numbers. The words of both stay, and the same words are not said twice.
    expect(await listed({ ...session, rpe: 5, distance_m: 0, title: "Legs", notes: "Easy" }, copy)).toEqual([["watch", 5, 320, 0, "Legs", "Easy\nLeft knee sore"]]);
    expect(await listed(session, hand("a", "18:00", "18:30", { title: "Bench press", notes: "Shoulder" }), hand("b", "18:30", "19:00", { title: "Bench", notes: "" })))
      .toEqual([["watch", 7, 320, null, "Bench press, Bench", "Shoulder"]]);
    // Two synced parts of one hand log share its distance by length.
    expect((await listed(watch("first", "18:00", "18:14"), watch("rest", "18:14", "18:56"), copy)).map((w) => [w[0], w[3]])).toEqual([["first", 6000], ["rest", 18000]]);
    // Parts that were measured keep their own, and the others share only what is left of it.
    const parts = async (measured: number) => (await listed(watch("first", "18:00", "18:14", { distance_m: measured, active_kcal: 100 }),
      ...[["second", "18:14", "18:42"], ["third", "18:42", "18:56"]].map(([id, from, to]) => watch(id, from, to, { active_kcal: null })), copy)).map((w) => [w[0], w[2], w[3]]);
    expect(await parts(21000)).toEqual([["first", 100, 21000], ["second", 160, 2000], ["third", 80, 1000]]);
    expect(await parts(0)).toEqual([["first", 100, 0], ["second", 160, 16000], ["third", 80, 8000]]);
    expect(await parts(25000)).toEqual([["first", 100, 25000], ["second", 160, 0], ["third", 80, 0]]);
    // A copy that began before midnight (05:00 UTC) is not listed on this day, but its session still says what it knows.
    expect(await listed(watch("watch", "05:01", "05:46"), { ...copy, start_time: at("04:46"), end_time: at("05:46") })).toEqual([["watch", 7, 320, 24000, "Legs", "Left knee sore"]]);
    // With a second hand log on this side of midnight, the same words still come once.
    const night = [watch("watch", "05:01", "05:46", { title: "Strength", notes: "Easy" }), ...["04:46", "05:02"].map((from) => ({ ...copy, id: from, start_time: at(from), end_time: at("05:46") }))];
    expect(await listed(...night)).toEqual([["watch", 7, 320, 24000, "Strength, Legs", "Easy\nLeft knee sore"]]);
    // Another time or another kind of session is another workout, and keeps its own words.
    const others = [hand("later", "20:00", "20:30", { notes: "Stretching" }), hand("ride", "18:02", "18:58", { modality: "endurance", title: "Ride" })];
    expect(await listed(session, ...others)).toEqual([["watch", null, 320, null, null, null], ["later", 7, null, null, null, "Stretching"], ["ride", 7, null, null, "Ride", null]]);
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

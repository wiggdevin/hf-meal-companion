import { describe, expect, it, vi } from "vitest";
import { mergedDays } from "@/lib/server/health-daily";
import { listSessions } from "@/lib/server/training-sessions";
import { HEALTH_TOOL_SCOPES, registerHealthTools,
  type McpServerLike } from "@/lib/mcp/health-tools";

vi.mock("@/lib/server/health-daily", () => ({ mergedDays: vi.fn() }));
vi.mock("@/lib/server/training-sessions", () => ({ listSessions: vi.fn() }));

type Tool = { name: string; config: { description: string; inputSchema: { parse: (v: unknown) => unknown } };
  run: (args: Record<string, unknown>) => Promise<{ isError?: boolean; content: { text: string }[] }> };

function fakeServer(): { server: McpServerLike; tools: Tool[] } {
  const tools: Tool[] = [];
  const server = { registerTool: (name: string, config: Tool["config"], run: Tool["run"]) => {
    tools.push({ name, config, run });
  } } as unknown as McpServerLike;
  return { server, tools };
}

describe("registerHealthTools", () => {
  it("registers the user-scoped health, workout, sleep and dynamic nutrition tools", () => {
    const { server, tools } = fakeServer();
    registerHealthTools(server, { userId: "user-1", admin: {} as never });
    expect(tools.map((t) => t.name)).toEqual([
      "get_body_data", "list_training_sessions", "get_workouts", "get_sleep", "get_dynamic_nutrition", "log_workout", "log_sleep",
    ]);
    expect(HEALTH_TOOL_SCOPES).toEqual({
      get_body_data: "read",
      list_training_sessions: "health:read",
      get_workouts: "health:read",
      get_sleep: "health:read",
      get_dynamic_nutrition: "health:read",
      log_workout: "health:write",
      log_sleep: "health:write",
    });
  });

  it("returns the merged days for the token's user, never a body-supplied id", async () => {
    vi.mocked(mergedDays).mockResolvedValue([{ local_date: "2026-09-15", steps: 1300,
      active_kcal: 96, sleep_minutes: 444, body_mass_kg: 57.6, resting_heart_rate: 47,
      hrv_sdnn: 45, readiness_score: 78, sources: ["Oura"], provenance: {} }]);
    const { server, tools } = fakeServer();
    registerHealthTools(server, { userId: "user-1", admin: {} as never });

    const out = await tools[0].run({ from: "2026-09-15", to: "2026-09-15",
      user_id: "someone-else" });
    expect(vi.mocked(mergedDays).mock.calls[0][1]).toBe("user-1");
    expect(JSON.parse(out.content[0].text)[0].sleep_minutes).toBe(444);
    expect(JSON.parse(out.content[0].text)[0].readiness_score).toBe(78);
  });

  it("rejects a window over 90 days in the tool body with isError", async () => {
    const { server, tools } = fakeServer();
    registerHealthTools(server, { userId: "user-1", admin: {} as never });
    const out = await tools[0].run({ from: "2026-01-01", to: "2026-09-15" });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toMatch(/90 days/);
  });

  // Eighth round, finding 4: the tool serializes the shared roll-up as it stands, so a fractional
  // reading is not rounded on its way to an agent either.
  it("serializes a fractional RHR and HRV unrounded", async () => {
    vi.mocked(mergedDays).mockResolvedValue([{ local_date: "2026-09-15", steps: 1300,
      active_kcal: 96, sleep_minutes: 444, body_mass_kg: 57.6, resting_heart_rate: 47.4,
      hrv_sdnn: 45.375, readiness_score: 78, sources: ["Oura"], provenance: {} }]);
    const { server, tools } = fakeServer();
    registerHealthTools(server, { userId: "user-1", admin: {} as never });
    const out = await tools[0].run({ from: "2026-09-15", to: "2026-09-15" });
    expect(JSON.parse(out.content[0].text)[0]).toMatchObject({ resting_heart_rate: 47.4,
      hrv_sdnn: 45.375 });
  });

  // W037 (audit A104): the shape alone let 2026-02-31 roll into March and 2026-13-01 throw.
  it.each([["2026-02-30", "2026-03-05"], ["2026-13-01", "2026-13-05"], ["2026-04-31", "2026-05-02"],
    ["2026-03-01", "2026-02-29"]])("rejects the impossible date in %s..%s", async (from, to) => {
    vi.mocked(mergedDays).mockClear();
    const { server, tools } = fakeServer();
    registerHealthTools(server, { userId: "user-1", admin: {} as never });
    expect(() => tools[0].config.inputSchema.parse({ from, to })).toThrow();
    const out = await tools[0].run({ from, to });
    expect(out.content[0].text).toMatch(/real calendar dates/);
    expect(mergedDays).not.toHaveBeenCalled();
  });

  it("accepts a leap day", () => {
    const { server, tools } = fakeServer();
    registerHealthTools(server, { userId: "user-1", admin: {} as never });
    expect(() => tools[0].config.inputSchema.parse({ from: "2028-02-29", to: "2028-03-01" }))
      .not.toThrow();
  });

  it("sanitizes raw database errors and sets isError on validation failures across all 6 tools", async () => {
    vi.mocked(mergedDays).mockRejectedValueOnce(new Error('relation "secret_internal_table" violates constraint'));
    const { server, tools } = fakeServer();
    registerHealthTools(server, { userId: "user-1", admin: {} as never });
    const dbErr = await tools[0].run({ from: "2026-09-15", to: "2026-09-15" });
    expect(dbErr.isError).toBe(true);
    expect(JSON.parse(dbErr.content[0].text)).toEqual({ error: "unavailable" });
    expect(dbErr.content[0].text).not.toContain("secret_internal_table");

    const logWorkoutTool = tools.find((t) => t.name === "log_workout")!;
    const badWorkout = await logWorkoutTool.run({
      requestId: "req-1",
      modality: "strength",
      start: "2026-09-15T17:00:00Z",
      end: "2026-09-15T17:45:00Z",
      tz: "NotAZone",
    });
    expect(badWorkout.isError).toBe(true);
    expect(JSON.parse(badWorkout.content[0].text).error).toBe("invalid_arguments");

    const logSleepTool = tools.find((t) => t.name === "log_sleep")!;
    const badSleep = await logSleepTool.run({
      requestId: "req-1",
      start: "2026-09-15T23:00:00Z",
      end: "2026-09-16T06:30:00Z",
      tz: "NotAZone",
    });
    expect(badSleep.isError).toBe(true);
    expect(JSON.parse(badSleep.content[0].text).error).toBe("invalid_arguments");
  });

  it("JG-005: log_workout requires requestId in schema, handler, and description", async () => {
    const { server, tools } = fakeServer();
    registerHealthTools(server, { userId: "user-1", admin: {} as never });
    const logWorkoutTool = tools.find((t) => t.name === "log_workout")!;

    expect(logWorkoutTool.config.description).toMatch(/required requestId/i);
    expect(logWorkoutTool.config.description).not.toMatch(/requestId is optional/i);

    const missingReqId = {
      modality: "strength",
      start: "2026-09-15T17:00:00Z",
      end: "2026-09-15T17:45:00Z",
    };
    expect(() => logWorkoutTool.config.inputSchema.parse(missingReqId)).toThrow();
    const direct = await logWorkoutTool.run(missingReqId);
    expect(direct.isError).toBe(true);
    expect(JSON.parse(direct.content[0].text).error).toBe("invalid_arguments");
  });

  it("list_training_sessions scopes strictly to ctx.userId, honors limit, and sanitizes errors", async () => {
    vi.mocked(listSessions).mockResolvedValueOnce({
      active: null,
      unreadable: null,
      recent: [
        { id: "11111111-1111-4111-8111-111111111111", kind: "lift", title: "Legs", startedAt: "2027-03-10T10:00:00.000Z", endedAt: "2027-03-10T10:45:00.000Z", tz: "UTC" },
        { id: "22222222-2222-4222-8222-222222222222", kind: "run", title: null, startedAt: "2027-03-09T10:00:00.000Z", endedAt: "2027-03-09T10:30:00.000Z", tz: "UTC" },
      ],
    });
    const { server, tools } = fakeServer();
    registerHealthTools(server, { userId: "user-1", admin: {} as never });
    const listTool = tools.find((t) => t.name === "list_training_sessions")!;

    const out = await listTool.run({ limit: 1, user_id: "someone-else" });
    expect(out.isError).toBeUndefined();
    expect(vi.mocked(listSessions).mock.calls[0][1]).toBe("user-1");
    expect(JSON.parse(out.content[0].text)).toMatchObject({
      active: null,
      unreadable: null,
      recent: [{ id: "11111111-1111-4111-8111-111111111111", kind: "lift", title: "Legs" }],
    });

    const badLimit = await listTool.run({ limit: 50 });
    expect(badLimit.isError).toBe(true);
    expect(JSON.parse(badLimit.content[0].text).error).toBe("invalid_arguments");

    vi.mocked(listSessions).mockRejectedValueOnce(new Error('relation "training_sessions" failed'));
    const errOut = await listTool.run({});
    expect(errOut.isError).toBe(true);
    expect(JSON.parse(errOut.content[0].text)).toEqual({ error: "unavailable" });
    expect(errOut.content[0].text).not.toContain("training_sessions");
  });
});

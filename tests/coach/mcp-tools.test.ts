import { afterEach, describe, expect, it, vi } from "vitest";
import { buildToolSpec } from "@/lib/coach/prompt";
import { lookupTool } from "@/lib/coach/registry";
import { askSource, withSource } from "@/lib/coach/source";
import { COACH_TOOL_SCOPES, registerCoachTools } from "@/lib/mcp/coach-tools";
import { HttpError } from "@/lib/server/auth";
import { defaultPorts } from "@/lib/server/coach-ports";
import { hasScope } from "@/lib/server/tokens";
import { fakeDb } from "./_w4c2_db";

afterEach(() => vi.unstubAllEnvs());
type Row = { id: number; seq: number; created_at: string; role?: string; content?: string };
const recorder = () => {
  const tools = new Map<string, (args: never) => Promise<{ content: { text: string }[] }>>();
  return { tools, registerTool(name: string, _c: unknown, handler: never) { tools.set(name, handler as never); } };
};
function messagesDb(rows: Row[]) {
  const calls: { ascending?: boolean; limit?: number } = {};
  const orders: { column: keyof Row; ascending: boolean }[] = [];
  const chain: Record<string, unknown> = {
    select: () => chain, eq: () => chain, is: () => chain, gte: () => chain,
    order: (column: keyof Row, o: { ascending: boolean }) => { calls.ascending ??= o.ascending; orders.push({ column, ascending: o.ascending }); return chain; },
    limit: async (n: number) => {
      calls.limit = n;
      const sorted = [...rows].sort((a, b) => {
        for (const { column, ascending } of orders) {
          const d = String(a[column]).localeCompare(String(b[column]), undefined, { numeric: true });
          if (d !== 0) return ascending ? d : -d;
        }
        return 0;
      });
      return { data: sorted.slice(0, n), error: null };
    },
  };
  return { calls, admin: { from: () => chain } };
}

describe("registerCoachTools & expenditure port", () => {
  it("registers exact tools/scopes, binds user_id, enforces write scope, and orders messages (W037)", async () => {
    const server = recorder();
    registerCoachTools(server as never, { userId: "u1", admin: {} as never });
    expect([...server.tools.keys()].sort()).toEqual(["get_constraints", "list_coach_messages", "set_constraints"]);
    expect(COACH_TOOL_SCOPES).toEqual({ get_constraints: "read", list_coach_messages: "read", set_constraints: "constraints:write" });
    expect(hasScope(["read"], COACH_TOOL_SCOPES.set_constraints)).toBe(false);
    expect(() => { if (!hasScope(["read"], COACH_TOOL_SCOPES.set_constraints)) throw new HttpError(403, "forbidden", "nope"); }).toThrow(HttpError);
    expect(hasScope(["read"], COACH_TOOL_SCOPES.get_constraints)).toBe(true);

    const scoped = fakeDb();
    registerCoachTools(server as never, { userId: "u1", admin: scoped.client });
    await server.tools.get("list_coach_messages")!({ limit: 10, userId: "u2" } as never);
    expect(scoped.reads[0].filters).toEqual({ user_id: "u1", "coach_threads.deleted_at": null });

    const at = "2026-10-11T10:00:00.000Z";
    registerCoachTools(server as never, { userId: "u1", admin: messagesDb([{ id: 1, seq: 1, created_at: at }, { id: 2, seq: 2, created_at: at }]).admin as never });
    expect(JSON.parse((await server.tools.get("list_coach_messages")!({} as never)).content[0].text).map((r: Row) => r.id)).toEqual([1, 2]);

    const content = withSource("Is this for me?", askSource("Post", "I keep kosher", "swap"));
    registerCoachTools(server as never, { userId: "u1", admin: messagesDb([{ id: 1, seq: 1, created_at: at, role: "user", content }]).admin as never });
    expect(JSON.parse((await server.tools.get("list_coach_messages")!({} as never)).content[0].text)[0])
      .toMatchObject({ content: "Is this for me?", askedAbout: { title: "Post", text: "I keep kosher" } });

    const history = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, seq: i + 1,
      created_at: new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toISOString() }));
    const newest = messagesDb(history);
    registerCoachTools(server as never, { userId: "u1", admin: newest.admin as never });
    expect(JSON.parse((await server.tools.get("list_coach_messages")!({ limit: 3 } as never)).content[0].text).map((r: Row) => r.id)).toEqual([298, 299, 300]);
    const allIds = JSON.parse((await server.tools.get("list_coach_messages")!({} as never)).content[0].text).map((r: Row) => r.id);
    expect([allIds.length, allIds[0], allIds.at(-1)]).toEqual([50, 251, 300]);
    await server.tools.get("list_coach_messages")!({ sinceIso: "2026-01-02T00:00:00Z", limit: 2 } as never);
    const oldest = messagesDb(history);
    registerCoachTools(server as never, { userId: "u1", admin: oldest.admin as never });
    await server.tools.get("list_coach_messages")!({ sinceIso: "2026-01-02T00:00:00Z", limit: 2 } as never);
    expect(oldest.calls.ascending).toBe(true);
  });

  it("gates activity context fields and tool descriptions behind COACH_ACTIVITY_CONTEXT_ENABLED", async () => {
    const activityContext = { version: "activity-1.0.0", asOf: "2026-09-20", timeZone: "America/Denver",
      currentStepsAvg: 3200, currentDays: 6, baselineStepsAvg: 8000, baselineDays: 24, deviationPct: -0.6,
      band: "lower", activeKcal7dAvg: 520, activeKcalDays: 6, residualKcal: -40, smoothing: "corroborated", targetAdjustmentKcal: 0 };
    const { client } = fakeDb({ tables: {
      expenditure_estimates: [{ local_date: "2026-09-20", status: "estimating", tdee_kcal: 2180, weight_trend_kg: 58.1,
        intake_completeness: 0.93, qualified_days: 21, weigh_in_count: 13, confidence: 0.82, reason: null,
        engine_version: "exp-2.0.0", activity_context: activityContext, learning_days_remaining: 0 }],
      user_settings: [{ sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 58, body_fat_pct: null, activity_level: "moderate" }],
    } });
    vi.stubEnv("COACH_ACTIVITY_CONTEXT_ENABLED", "false");
    const hidden = await defaultPorts(client, client, () => "id", { tz: "UTC", date: "2026-09-20" }).latestEstimate("u1") as Record<string, unknown>;
    expect(hidden).not.toHaveProperty("activityContext"); expect(hidden).not.toHaveProperty("learningDaysRemaining");
    expect(hidden.profileTdeeKcal).toEqual(expect.any(Number));
    const tool = lookupTool("get_expenditure_status")!;
    expect(tool).toMatchObject({ effect: "read", maxCallsPerTurn: 1 });
    expect(buildToolSpec([tool])[0].description).toBe(
      "The advisory expenditure estimate: status (burn_in, held, estimating or blocked), the TDEE number when "
      + "there is one, the weight trend and the confidence. Advisory only — never a target.");

    vi.stubEnv("COACH_ACTIVITY_CONTEXT_ENABLED", "true");
    const visible = await defaultPorts(client, client, () => "id", { tz: "UTC", date: "2026-09-20" }).latestEstimate("u1") as Record<string, unknown>;
    expect(visible).toMatchObject({ activityContext, learningDaysRemaining: 0 });
    expect(visible.profileTdeeKcal).toEqual(expect.any(Number));
    const onDesc = buildToolSpec([tool])[0].description;
    for (const s of ["activity context when available", "profile TDEE", "learning progress"]) expect(onDesc).toContain(s);
  });
});

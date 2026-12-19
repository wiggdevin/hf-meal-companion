import { afterEach, describe, expect, it, vi } from "vitest";
import { EXPENDITURE_TOOL_SCOPES, registerExpenditureTools } from "@/lib/mcp/expenditure-tools";
import { activityCtx, EXP2_NULLS } from "./_fixtures";
import { fakeDb } from "./_harness";

type Tool = { name: string; description: string; handler: (a: unknown) => Promise<{ content: { text: string }[] }> };
const setup = (admin: never, flag?: string) => {
  if (flag !== undefined) vi.stubEnv("COACH_ACTIVITY_CONTEXT_ENABLED", flag);
  const tools: Tool[] = [];
  registerExpenditureTools({ registerTool: (name: string, cfg: { description: string }, handler: Tool["handler"]) =>
    tools.push({ name, description: cfg.description, handler }) } as never, { userId: "u1", admin });
  return tools;
};
const emptyAdmin = fakeDb({ user_settings: [{ first_opened_at: "2026-08-01T00:00:00.000Z", ramp_override: 3 }] }).admin;
const CTX = activityCtx();
const estAdmin = fakeDb({
  expenditure_estimates: [{ local_date: "2026-09-20", status: "estimating", tdee_kcal: 2180, weight_trend_kg: 58.1,
    intake_completeness: 0.93, qualified_days: 21, weigh_in_count: 13, confidence: 0.82, reason: null,
    engine_version: "exp-2.0.0", learning_days_remaining: 0, activity_context: CTX }],
  user_settings: [{ sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 58, body_fat_pct: null, activity_level: "moderate" }],
}).admin;
const json = async (t: Tool) => JSON.parse((await t.handler({})).content[0].text);
afterEach(() => vi.unstubAllEnvs());

describe("registerExpenditureTools", () => {
  it("registers read-only tools with flag-appropriate descriptions", () => {
    const on = setup(emptyAdmin, "true");
    expect([on.map((t) => t.name), EXPENDITURE_TOOL_SCOPES]).toEqual([
      ["get_expenditure_status", "get_targets"], { get_expenditure_status: "read", get_targets: "read" }]);
    for (const term of ["activity context", "profile TDEE", "learning progress", "Read-only"]) {
      expect(on[0].description).toContain(term);
    }
    expect(setup(emptyAdmin, "false")[0].description).toBe(
      "The advisory expenditure estimate: status, TDEE in kcal, confidence and the reason string. "
      + "Read-only; it can neither propose nor set a target.");
  });

  it("handles missing estimate/profile, flag on/off payloads, and get_targets needs_profile", async () => {
    const held = await json(setup(emptyAdmin, "true")[0]);
    expect(held).toMatchObject({ status: "held", tdeeKcal: null, profileTdeeKcal: null, learningDaysRemaining: 21,
      reason: "Finish your profile — the estimate starts from your own numbers" });
    expect(held).not.toHaveProperty("activityContext");
    expect(await json(setup(estAdmin, "true")[0])).toEqual({
      status: "estimating", localDate: "2026-09-20", tdeeKcal: 2180, weightTrendKg: 58.1, confidence: 0.82,
      intakeCompleteness: 0.93, qualifiedDays: 21, weighInCount: 13, reason: null, engineVersion: "exp-2.0.0",
      activityContext: CTX, profileTdeeKcal: expect.any(Number), learningDaysRemaining: 0, ...EXP2_NULLS });
    const off = await json(setup(estAdmin, "false")[0]);
    expect(off).toMatchObject({ status: "estimating", tdeeKcal: 2180 });
    expect(["activityContext" in off, "learningDaysRemaining" in off, "profileTdeeKcal" in off]).toEqual([false, false, true]);
    const [, targets] = setup(emptyAdmin);
    expect(await json(targets)).toEqual({ status: "needs_profile", target: null });
    expect(targets.description).toContain("needs_profile");
    expect(targets.description).not.toContain("ramp");
  });
});

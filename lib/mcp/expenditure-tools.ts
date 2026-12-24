/** Read-only MCP expenditure and active-target tools. */
import type { createMcpHandler } from "mcp-handler";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { readAccountZoneStrict, resolveAccountDay } from "@/lib/server/account-day";
import { latestEstimate } from "@/lib/server/expenditure";
import { activeTargets } from "@/lib/server/targets";
import { safeTool } from "./tool";
export type McpServer = Parameters<Parameters<typeof createMcpHandler>[0]>[0];
export type ToolContext = { userId: string; admin: SupabaseClient };
export const EXPENDITURE_TOOL_SCOPES: Record<"get_expenditure_status" | "get_targets", "read"> = {
  get_expenditure_status: "read", get_targets: "read",
};
/** The account's own today. A zone that could not be read is an error: UTC is the last resort only for an account without a zone
 *  (AGENTS.md), and in the evening it would name tomorrow, with tomorrow's targets. */
const accountToday = async (ctx: ToolContext, purpose: string): Promise<string> =>
  resolveAccountDay({ purpose, storedZone: await readAccountZoneStrict(ctx.admin, ctx.userId) }).date;
export function registerExpenditureTools(server: McpServer, ctx: ToolContext): void {
  const activityContextEnabled = process.env.COACH_ACTIVITY_CONTEXT_ENABLED === "true";
  server.registerTool("get_expenditure_status", {
    title: "Expenditure status",
    description: activityContextEnabled
      ? "Advisory expenditure status: learned/profile TDEE, learning progress, confidence, reason, and activity context. Read-only."
      : "The advisory expenditure estimate: status, TDEE in kcal, confidence and the reason string. Read-only; it can neither propose nor set a target.",
    inputSchema: z.object({}),
  }, safeTool(async () => {
    const status = await latestEstimate(ctx.admin, ctx.userId, () => accountToday(ctx, "mcp get_expenditure_status"));
    if (activityContextEnabled) return status;
    const { activityContext: _a, learningDaysRemaining: _l, ...legacy } = status;
    void _a; void _l;
    return legacy;
  }, true));
  server.registerTool("get_targets", {
    title: "Active targets",
    description: "Effective calorie and macro targets per day type, or `needs_profile` with no numbers (read-only).",
    inputSchema: z.object({}),
  }, safeTool(async () => {
    const target = await activeTargets(ctx.admin, ctx.userId, await accountToday(ctx, "mcp get_targets"));
    return target ? { status: "ready", target } : { status: "needs_profile", target: null };
  }, true));
}

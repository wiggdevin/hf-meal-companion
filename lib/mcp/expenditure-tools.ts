/** Read-only MCP expenditure and active-target tools. */
import type { createMcpHandler } from "mcp-handler";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { latestEstimate } from "@/lib/server/expenditure";
import { activeTargets } from "@/lib/server/targets";
import { jsonText } from "./tool";
export type McpServer = Parameters<Parameters<typeof createMcpHandler>[0]>[0];
export type ToolContext = { userId: string; admin: SupabaseClient };
export const EXPENDITURE_TOOL_SCOPES: Record<"get_expenditure_status" | "get_targets", "read"> = {
  get_expenditure_status: "read", get_targets: "read",
};
export function registerExpenditureTools(server: McpServer, ctx: ToolContext): void {
  const activityContextEnabled = process.env.COACH_ACTIVITY_CONTEXT_ENABLED === "true";
  server.registerTool("get_expenditure_status", {
    title: "Expenditure status",
    description: activityContextEnabled
      ? "Advisory expenditure status: learned/profile TDEE, learning progress, confidence, reason, and activity context. Read-only."
      : "The advisory expenditure estimate: status, TDEE in kcal, confidence and the reason string. Read-only; it can neither propose nor set a target.",
    inputSchema: z.object({}),
  }, async () => {
    const status = await latestEstimate(ctx.admin, ctx.userId);
    if (activityContextEnabled) return { content: jsonText(status, true) };
    const { activityContext: _a, learningDaysRemaining: _l, ...legacy } = status;
    void _a; void _l;
    return { content: jsonText(legacy, true) };
  });
  server.registerTool("get_targets", {
    title: "Active targets",
    description: "Effective calorie and macro targets per day type, or `needs_profile` with no numbers (read-only).",
    inputSchema: z.object({}),
  }, async () => {
    const target = await activeTargets(ctx.admin, ctx.userId);
    return { content: jsonText(target ? { status: "ready", target } : { status: "needs_profile", target: null }, true) };
  });
}

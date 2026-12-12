import { z } from "zod";
import { uuidV5 } from "@/lib/foods/uuid5";
import { accountDay, addIsoDays } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { loggedEntries } from "@/lib/server/day-context";
import { readDailyEnergy } from "@/lib/server/day-energy";
import { dayTotalsCaveats, entryDaysInWindow } from "@/lib/server/log-recipe-coverage";
import { dayTotalsWithCaveats, dayTotalsWithCaveatsForClient } from "@/lib/server/day-totals";
import { listProposals } from "@/lib/server/proposals";
import { activeTargets, targetRevisionFromProfile } from "@/lib/server/targets";
import { MAX_CUPS } from "@/lib/today/water-gesture";
import type { McpServer, ToolContext } from "./expenditure-tools";
import { tool } from "./tool";

export const MEALS_TOOL_SCOPES = {
  get_today: "read", get_nutrition_totals: "read", log_water: "log:write",
  get_target_history: "read", get_pending_proposals: "read",
} as const;

export async function todaySummary(
  ctx: ToolContext, now = new Date(), requestedDate?: string,
  opts: { rls?: boolean } = {},
) {
  const { date: today, zone } = await accountDay(ctx.admin, ctx.userId,
    { purpose: opts.rls ? "today" : "agent", now });
  const date = requestedDate ?? today;
  const readTotals = opts.rls ? dayTotalsWithCaveatsForClient : dayTotalsWithCaveats;
  const [target, [totals], water] = await Promise.all([
    activeTargets(ctx.admin, ctx.userId, date),
    readTotals(ctx.admin, ctx.userId, [date]),
    ctx.admin.from("water_log").select("cups,rev").eq("user_id", ctx.userId)
      .eq("local_date", date).maybeSingle(),
  ]);
  if (water.error) throw water.error;
  return { date, zone, status: target ? "ready" : "needs_profile", target, totals, water: water.data };
}

export function registerMealsTools(server: McpServer, ctx: ToolContext) {
  tool(server, "get_today", "Today's (or an optional YYYY-MM-DD date's) effective targets, logged meals and items, water and measured totals.",
    { date: z.iso.date().optional() }, async ({ date }) => {
      const summary = await todaySummary(ctx, new Date(), date);
      return { ...summary, meals: await loggedEntries(ctx.admin, ctx.userId, summary.date) };
    });

  tool(server, "get_nutrition_totals", "Inclusive dates, at most 31 days. Unknown amounts are null. Keep coverage caveats.",
    { from: z.iso.date(), to: z.iso.date() }, async ({ from, to }) => {
      const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
      if (span < 0 || span >= 31 || from.startsWith("0000") || to.startsWith("9999")) {
        throw new HttpError(400, "invalid_range", "Choose 1 to 31 days in a supported calendar year.");
      }
      // At most 93 macro rows. Read the whole window instead of issuing two RPCs per day.
      const [energy, macros, check] = await Promise.all([
        readDailyEnergy(ctx.admin, ctx.userId, from, to),
        ctx.admin.from("daily_totals").select("local_date,nutrient_code,amount,items_with_value")
          .eq("user_id", ctx.userId).gte("local_date", from).lte("local_date", to)
          .in("nutrient_code", ["protein", "carbohydrate", "fat_total"]),
        entryDaysInWindow(ctx.admin, ctx.userId, from, to, "mark"),
      ]);
      if (macros.error) throw macros.error;
      return Array.from({ length: span + 1 }, (_, i) => {
        const date = addIsoDays(from, i);
        const day = energy.get(date);
        const amount = (code: string) => macros.data?.find(row => row.local_date === date
          && row.nutrient_code === code && row.items_with_value > 0)?.amount ?? null;
        return { local_date: date, kcal: day?.kcal ?? null, energyCoverage: day?.coverage ?? null,
          protein: amount("protein"), carbs: amount("carbohydrate"), fat: amount("fat_total"),
          ...dayTotalsCaveats(check.days.get(date)) };
      });
    });

  tool(server, "log_water", "Set total cups for a date. Reuse the request UUID on retry. A conflict requires a fresh read.",
    { date: z.iso.date(), cups: z.int().min(0).max(MAX_CUPS), requestId: z.uuid() },
    async ({ date, cups, requestId }) => {
      const current = await ctx.admin.from("water_log").select("rev").eq("user_id", ctx.userId)
        .eq("local_date", date).maybeSingle();
      if (current.error) throw current.error;
      // change_log op ids are global. Namespace by account before entering the sync transaction.
      const opId = await uuidV5(ctx.userId, `mcp-water:${requestId}`);
      const { data, error } = await ctx.admin.rpc("apply_sync_op", { p_user_id: ctx.userId,
        p_op: { op_id: opId, entity: "water_log", entity_id: date, payload: { cups },
          kind: current.data ? "update" : "create", base_rev: current.data?.rev ?? 0,
          client_ts: new Date().toISOString() } });
      if (error) throw error;
      if (data?.status === "conflict") throw new HttpError(409, "conflict", "Water changed. Read again.");
      if (data?.status !== "applied" && data?.status !== "duplicate") throw new Error("Water unavailable");
      return { status: data.status, requestId };
    });

  tool(server, "get_target_history", "Recent server revisions in descending revision order.",
    { limit: z.int().min(1).max(100).optional() }, async ({ limit }) => {
      const { data, error } = await ctx.admin.from("target_profiles").select("*")
        .eq("user_id", ctx.userId).order("rev", { ascending: false }).limit(limit ?? 20);
      if (error) throw error;
      return (data ?? []).map(targetRevisionFromProfile).filter(Boolean);
    });

  tool(server, "get_pending_proposals", "Pending expenditure proposals. Read only.",
    {}, () => listProposals(ctx.admin, ctx.userId, "pending"));
}

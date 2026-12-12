/**
 * User-scoped MCP health, workout, sleep and Liquid Dynamic Nutrition tools (spec §5 + Lanes 3 & 4).
 * Runs on the privileged boundary: `ctx.userId` comes strictly from the verified token row and
 * every read/write is explicitly scoped to it.
 */
import type { createMcpHandler } from "mcp-handler";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { MAX_DAILY_WINDOW_DAYS, WORKOUT_MODALITIES } from "@/lib/health/contract";
import { sleepCreateSchema, workoutCreateSchema } from "@/lib/health/workouts";
import { accountDay } from "@/lib/server/account-day";
import { dynamicNutritionFor } from "@/lib/server/dynamic-nutrition";
import { mergedDays } from "@/lib/server/health-daily";
import { isCalendarDate } from "@/lib/server/validate";
import {
  createManualSleep, createWorkout, listManualSleep, listWorkouts,
} from "@/lib/server/workouts";

export type McpServerLike = Parameters<Parameters<typeof createMcpHandler>[0]>[0];

export const HEALTH_TOOL_SCOPES = {
  get_body_data: "read",
  get_workouts: "health:read",
  get_sleep: "health:read",
  get_dynamic_nutrition: "health:read",
  log_workout: "health:write",
  log_sleep: "health:write",
} as const;

const isoDate = z.string().refine(isCalendarDate, "Expected a real calendar date, YYYY-MM-DD.");

export { isCalendarDate };

const textResult = (text: string) => ({ content: [{ type: "text" as const, text }] });
const jsonResult = (value: unknown) => textResult(JSON.stringify(value, null, 2));

function validRange(from: string, to: string): string | null {
  if (!isCalendarDate(from) || !isCalendarDate(to)) {
    return "Ask with real calendar dates, YYYY-MM-DD.";
  }
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (!Number.isFinite(span) || span < 0 || span + 1 > MAX_DAILY_WINDOW_DAYS) {
    return `Ask for a range of at most ${MAX_DAILY_WINDOW_DAYS} days, from before to.`;
  }
  return null;
}

export function registerHealthTools(server: McpServerLike,
    ctx: { userId: string; admin: SupabaseClient }): void {
  server.registerTool(
    "get_body_data",
    {
      title: "Their body data",
      description:
        "Merged daily steps, active energy, sleep minutes, weight (kg), resting heart rate (bpm), " +
        "HRV (ms, sdnn) and Oura readiness (score) for a date range, max 90 days. RHR is the day's " +
        "minimum, HRV the day's mean and readiness the day's latest sample. null means no " +
        "observation that day — it is never a zero.",
      inputSchema: z.object({ from: isoDate, to: isoDate }),
    },
    async ({ from, to }: { from: string; to: string }) => {
      const bad = validRange(from, to);
      if (bad) return textResult(bad);
      const days = await mergedDays(ctx.admin, ctx.userId, from, to);
      return jsonResult(days);
    },
  );

  server.registerTool(
    "get_workouts",
    {
      title: "Read workouts",
      description:
        "Live HealthKit and manually logged workouts for a calendar date range (max 90 days), " +
        "including modality, duration, active kcal, average HR, RPE and source.",
      inputSchema: z.object({ from: isoDate, to: isoDate }),
    },
    async ({ from, to }: { from: string; to: string }) => {
      const bad = validRange(from, to);
      if (bad) return textResult(bad);
      const workouts = await listWorkouts(ctx.admin, ctx.userId, from, to);
      return jsonResult({ workouts });
    },
  );

  server.registerTool(
    "get_sleep",
    {
      title: "Read sleep and recovery",
      description:
        "Device sleep, HRV, resting heart rate, readiness and manually logged sleep nights for a " +
        "calendar date range (max 90 days).",
      inputSchema: z.object({ from: isoDate, to: isoDate }),
    },
    async ({ from, to }: { from: string; to: string }) => {
      const bad = validRange(from, to);
      if (bad) return textResult(bad);
      const [days, manual] = await Promise.all([
        mergedDays(ctx.admin, ctx.userId, from, to),
        listManualSleep(ctx.admin, ctx.userId, from, to),
      ]);
      const manualByDate = new Map(manual.map((m) => [m.localDate, m]));
      const nights = days.map((d) => ({
        date: d.local_date,
        minutes: d.sleep_minutes ?? manualByDate.get(d.local_date)?.minutes ?? null,
        hrv: d.hrv_sdnn,
        rhr: d.resting_heart_rate,
        readiness: d.readiness_score,
        manual: manualByDate.get(d.local_date) ?? null,
      }));
      return jsonResult({ nights });
    },
  );

  server.registerTool(
    "get_dynamic_nutrition",
    {
      title: "Read Liquid Dynamic Nutrition",
      description:
        "Read-only Liquid Dynamic Nutrition calculation for a date (defaults to today in the " +
        "account's time zone): baseline server targets, real-time + 7-day rolling dynamic delta " +
        "with locked protein, recovery state, drivers and hold status.",
      inputSchema: z.object({ date: isoDate.optional() }),
    },
    async ({ date }: { date?: string }) => {
      const now = new Date();
      const day = await accountDay(ctx.admin, ctx.userId, { purpose: "mcp get_dynamic_nutrition", now });
      const targetDate = date ?? day.date;
      if (!isCalendarDate(targetDate)) return textResult("Ask with a real calendar date, YYYY-MM-DD.");
      const result = await dynamicNutritionFor(ctx.admin, ctx.userId, {
        date: targetDate, today: day.date, zone: day.zone ?? "UTC", now,
      });
      return jsonResult(result);
    },
  );

  server.registerTool(
    "log_workout",
    {
      title: "Log a workout",
      description:
        "Record a manual workout session (strength, endurance, hiit, recovery, or other) with ISO " +
        "start/end timestamps and optional active kcal, RPE (1-10) and notes.",
      inputSchema: z.object({
        modality: z.enum(WORKOUT_MODALITIES),
        title: z.string().trim().min(1).max(120).nullable().optional(),
        start: z.iso.datetime({ offset: true }),
        end: z.iso.datetime({ offset: true }),
        tz: z.string().min(1).max(64).default("UTC"),
        activeKcal: z.number().min(0).max(10000).nullable().optional(),
        rpe: z.number().int().min(1).max(10).nullable().optional(),
        notes: z.string().trim().max(500).nullable().optional(),
      }),
    },
    async (args) => {
      const parsed = workoutCreateSchema.safeParse(args);
      if (!parsed.success) return jsonResult({ error: parsed.error.issues[0]?.message ?? "Invalid workout." });
      const workout = await createWorkout(ctx.admin, ctx.userId, parsed.data);
      return jsonResult({ workout });
    },
  );

  server.registerTool(
    "log_sleep",
    {
      title: "Log a sleep night",
      description:
        "Record a manual sleep night idempotently using requestId, ISO start/end timestamps, IANA " +
        "time zone, and optional 1-5 quality rating and notes.",
      inputSchema: z.object({
        requestId: z.string().min(1).max(100),
        start: z.iso.datetime({ offset: true }),
        end: z.iso.datetime({ offset: true }),
        tz: z.string().min(1).max(64).default("UTC"),
        quality: z.number().int().min(1).max(5).nullable().optional(),
        notes: z.string().trim().max(500).nullable().optional(),
      }),
    },
    async (args) => {
      const parsed = sleepCreateSchema.safeParse(args);
      if (!parsed.success) return jsonResult({ error: parsed.error.issues[0]?.message ?? "Invalid sleep entry." });
      const sleep = await createManualSleep(ctx.admin, ctx.userId, parsed.data);
      return jsonResult({ sleep });
    },
  );
}

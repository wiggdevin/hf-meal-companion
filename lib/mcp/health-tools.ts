/**
 * User-scoped MCP health, workout, sleep and Liquid Dynamic Nutrition tools (spec §5 + Lanes 3 & 4).
 * Runs on the privileged boundary: `ctx.userId` comes strictly from the verified token row and
 * every read/write is explicitly scoped to it.
 */
import type { createMcpHandler } from "mcp-handler";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ianaTimeZoneSchema, MAX_DAILY_WINDOW_DAYS, WORKOUT_MODALITIES } from "@/lib/health/contract";
import { sleepCreateSchema, workoutCreateSchema } from "@/lib/health/workouts";
import {
  ACCOUNT_DAY_LAST_RESORT_ZONE, accountDay, readAccountZoneStrict, resolveAccountDay,
} from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { dynamicNutritionFor } from "@/lib/server/dynamic-nutrition";
import { mergedDays } from "@/lib/server/health-daily";
import { isCalendarDate } from "@/lib/server/validate";
import { listSessions } from "@/lib/server/training-sessions";
import {
  createManualSleep, createWorkout, listManualSleep, listWorkouts,
} from "@/lib/server/workouts";

export type McpServerLike = Parameters<Parameters<typeof createMcpHandler>[0]>[0];

export const HEALTH_TOOL_SCOPES = {
  get_body_data: "read",
  list_training_sessions: "health:read",
  get_workouts: "health:read",
  get_sleep: "health:read",
  get_dynamic_nutrition: "health:read",
  log_workout: "health:write",
  log_sleep: "health:write",
} as const;

const isoDate = z.string().refine(isCalendarDate, "Expected a real calendar date, YYYY-MM-DD.");

export { isCalendarDate };

const textContent = (text: string) => [{ type: "text" as const, text }];
const jsonContent = (value: unknown) => textContent(JSON.stringify(value, null, 2));

function safeTool<Args>(run: (args: Args) => Promise<unknown>) {
  return async (args: Args) => {
    try {
      return { content: jsonContent(await run(args)) };
    } catch (error) {
      const payload = error instanceof HttpError
        ? { error: error.code, message: error.message }
        : { error: "unavailable" };
      return { isError: true, content: textContent(JSON.stringify(payload)) };
    }
  };
}

function assertValidRange(from: string, to: string): void {
  if (!isCalendarDate(from) || !isCalendarDate(to)) {
    throw new HttpError(400, "invalid_arguments", "Ask with real calendar dates, YYYY-MM-DD.");
  }
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (!Number.isFinite(span) || span < 0 || span + 1 > MAX_DAILY_WINDOW_DAYS) {
    throw new HttpError(400, "invalid_arguments",
      `Ask for a range of at most ${MAX_DAILY_WINDOW_DAYS} days, from before to.`);
  }
}

/**
 * The zone for a log that names none. A failed read fails the call (safe to retry): saving under UTC
 * would file an evening on the next day and report success. UTC is only for an account with no stored zone.
 */
async function storedZone(ctx: { userId: string; admin: SupabaseClient }, purpose: string): Promise<string> {
  const zone = await readAccountZoneStrict(ctx.admin, ctx.userId);
  return resolveAccountDay({ purpose, storedZone: zone }).zone ?? ACCOUNT_DAY_LAST_RESORT_ZONE;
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
    safeTool(async ({ from, to }: { from: string; to: string }) => {
      assertValidRange(from, to);
      return mergedDays(ctx.admin, ctx.userId, from, to);
    }),
  );

  server.registerTool(
    "list_training_sessions",
    {
      title: "List training sessions",
      description:
        "Read-only summary of the account's active training session (if any) and recent finished " +
        "training sessions (lifts, runs, rides), strictly scoped to the token owner. Unknown " +
        "energy or distance fields are returned as null, never estimated.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(20).optional(),
      }),
    },
    safeTool(async (args?: { limit?: number }) => {
      const limit = args?.limit;
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 20)) {
        throw new HttpError(400, "invalid_arguments", "limit must be an integer between 1 and 20.");
      }
      const { active, unreadable, recent } = await listSessions(ctx.admin, ctx.userId);
      return {
        active,
        unreadable,
        recent: limit === undefined ? recent : recent.slice(0, limit),
      };
    }),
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
    safeTool(async ({ from, to }: { from: string; to: string }) => {
      assertValidRange(from, to);
      const workouts = await listWorkouts(ctx.admin, ctx.userId, from, to);
      return { workouts };
    }),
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
    safeTool(async ({ from, to }: { from: string; to: string }) => {
      assertValidRange(from, to);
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
      return { nights };
    }),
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
    safeTool(async ({ date }: { date?: string }) => {
      if (date !== undefined && !isCalendarDate(date)) {
        throw new HttpError(400, "invalid_arguments", "Ask with a real calendar date, YYYY-MM-DD.");
      }
      const now = new Date();
      const day = await accountDay(ctx.admin, ctx.userId, { purpose: "mcp get_dynamic_nutrition", now });
      const targetDate = date ?? day.date;
      return dynamicNutritionFor(ctx.admin, ctx.userId, {
        date: targetDate, today: day.date, zone: day.zone ?? "UTC", now,
      });
    }),
  );

  server.registerTool(
    "log_workout",
    {
      title: "Log a workout",
      description:
        "Record a manual workout session idempotently using a required requestId (strength, " +
        "endurance, hiit, recovery, or other) with ISO start/end timestamps, optional IANA time " +
        "zone (default: the account's own), and optional active kcal, RPE (1-10) and notes. Use a " +
        "new requestId for each workout, and repeat it only to retry the same workout.",
      inputSchema: z.object({
        requestId: z.string().min(1).max(100),
        modality: z.enum(WORKOUT_MODALITIES),
        title: z.string().trim().min(1).max(120).nullable().optional(),
        start: z.iso.datetime({ offset: true }),
        end: z.iso.datetime({ offset: true }),
        tz: ianaTimeZoneSchema.optional(),
        activeKcal: z.number().min(0).max(10000).nullable().optional(),
        rpe: z.number().int().min(1).max(10).nullable().optional(),
        notes: z.string().trim().max(500).nullable().optional(),
      }),
    },
    safeTool(async (args) => {
      const requestIdCheck = z.string().min(1).max(100).safeParse(args.requestId);
      if (!requestIdCheck.success) {
        throw new HttpError(400, "invalid_arguments", "requestId is required (1-100 characters).");
      }
      const tz = args.tz ?? await storedZone(ctx, "mcp log_workout");
      const parsed = workoutCreateSchema.safeParse({ ...args, requestId: requestIdCheck.data, tz });
      if (!parsed.success) {
        throw new HttpError(400, "invalid_arguments", parsed.error.issues[0]?.message ?? "Invalid workout.");
      }
      const workout = await createWorkout(ctx.admin, ctx.userId, parsed.data);
      return { workout };
    }),
  );

  server.registerTool(
    "log_sleep",
    {
      title: "Log a sleep night",
      description:
        "Record a manual sleep night idempotently using requestId, ISO start/end timestamps, optional " +
        "IANA time zone (default: the account's own), and optional 1-5 quality rating and notes.",
      inputSchema: z.object({
        requestId: z.string().min(1).max(100),
        start: z.iso.datetime({ offset: true }),
        end: z.iso.datetime({ offset: true }),
        tz: ianaTimeZoneSchema.optional(),
        quality: z.number().int().min(1).max(5).nullable().optional(),
        notes: z.string().trim().max(500).nullable().optional(),
      }),
    },
    safeTool(async (args) => {
      const tz = args.tz ?? await storedZone(ctx, "mcp log_sleep");
      const parsed = sleepCreateSchema.safeParse({ ...args, tz });
      if (!parsed.success) {
        throw new HttpError(400, "invalid_arguments", parsed.error.issues[0]?.message ?? "Invalid sleep entry.");
      }
      const sleep = await createManualSleep(ctx.admin, ctx.userId, parsed.data);
      return { sleep };
    }),
  );
}

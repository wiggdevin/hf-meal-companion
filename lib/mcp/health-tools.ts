/** User-scoped MCP health, workout, sleep, and dynamic-nutrition tools. */
import type { createMcpHandler } from "mcp-handler";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ianaTimeZoneSchema, MAX_DAILY_WINDOW_DAYS, WORKOUT_MODALITIES } from "@/lib/health/contract";
import { nightMinutes, nightReach, nightsIn } from "@/lib/health/night";
import { sleepCreateSchema, withoutManualCopies, workoutCreateSchema } from "@/lib/health/workouts";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, readAccountZoneStrict, resolveAccountDay, type AccountDay } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { dynamicNutritionFor } from "@/lib/server/dynamic-nutrition";
import { mergedDays } from "@/lib/server/health-daily";
import { isCalendarDate } from "@/lib/server/validate";
import { listSessions } from "@/lib/server/training-sessions";
import { createManualSleep, createWorkout, listManualSleep, listWorkouts } from "@/lib/server/workouts";
import { safeTool } from "./tool";
export type McpServerLike = Parameters<Parameters<typeof createMcpHandler>[0]>[0];
export const HEALTH_TOOL_SCOPES = {
  get_body_data: "read", list_training_sessions: "health:read", get_workouts: "health:read",
  get_sleep: "health:read", get_dynamic_nutrition: "health:read",
  log_workout: "health:write", log_sleep: "health:write",
} as const;
export { isCalendarDate };
const isoDate = z.string().refine(isCalendarDate, "Expected a real calendar date, YYYY-MM-DD.");
function assertValidRange(from: string, to: string): void {
  if (!isCalendarDate(from) || !isCalendarDate(to)) {
    throw new HttpError(400, "invalid_arguments", "Ask with real calendar dates, YYYY-MM-DD.");
  }
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (!Number.isFinite(span) || span < 0 || span + 1 > MAX_DAILY_WINDOW_DAYS) {
    throw new HttpError(400, "invalid_arguments", `Ask for a range of at most ${MAX_DAILY_WINDOW_DAYS} days, from before to.`);
  }
}
type Ctx = { userId: string; admin: SupabaseClient };
// Fail on zone-read error rather than risking UTC shifting an evening to the next day.
const storedDay = async (ctx: Ctx, purpose: string, now = new Date()): Promise<AccountDay> =>
  resolveAccountDay({ purpose, now, storedZone: await readAccountZoneStrict(ctx.admin, ctx.userId) });
const storedZone = async (ctx: Ctx, purpose: string): Promise<string> => (await storedDay(ctx, purpose)).zone ?? ACCOUNT_DAY_LAST_RESORT_ZONE;
export function registerHealthTools(server: McpServerLike, ctx: Ctx): void {
  const reg = <Args,>(name: string, title: string, description: string, inputSchema: z.ZodType, run: (args: Args) => Promise<unknown>) =>
    server.registerTool(name, { title, description, inputSchema }, safeTool(run, true) as never);
  reg("get_body_data", "Their body data",
    "Merged daily steps, active energy, sleep minutes, weight (kg), RHR (bpm), HRV (ms; Oura overnight or Apple SDNN, check provenance), and Oura readiness (max 90 days; null means missing).",
    z.object({ from: isoDate, to: isoDate }),
    async ({ from, to }: { from: string; to: string }) => {
      assertValidRange(from, to);
      // A generic read token must not gain access to additional ring details
      // or exact sleep times when new fields appear in the app.
      return (await mergedDays(ctx.admin, ctx.userId, from, to)).map(d => ({
        local_date: d.local_date, steps: d.steps, active_kcal: d.active_kcal,
        sleep_minutes: d.sleep_minutes, body_mass_kg: d.body_mass_kg,
        resting_heart_rate: d.resting_heart_rate, hrv_sdnn: d.hrv_sdnn,
        readiness_score: d.readiness_score, sources: d.sources, provenance: d.provenance,
      }));
    });
  reg("list_training_sessions", "List training sessions",
    "Read-only summary of active and recent finished training sessions; unknown fields are null.",
    z.object({ limit: z.number().int().min(1).max(20).optional() }),
    async (args?: { limit?: number }) => {
      const limit = args?.limit;
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 20)) {
        throw new HttpError(400, "invalid_arguments", "limit must be an integer between 1 and 20.");
      }
      const { active, unreadable, recent } = await listSessions(ctx.admin, ctx.userId);
      return { active, unreadable, recent: limit === undefined ? recent : recent.slice(0, limit) };
    });
  reg("get_workouts", "Read workouts",
    "Live HealthKit and manually logged workouts for a calendar date range (max 90 days). A synced session and its hand-logged copy are one workout.",
    z.object({ from: isoDate, to: isoDate }),
    async ({ from, to }: { from: string; to: string }) => {
      assertValidRange(from, to);
      return { workouts: withoutManualCopies(await listWorkouts(ctx.admin, ctx.userId, from, to)) };
    });
  reg("get_sleep", "Read sleep and recovery",
    "Device sleep, HRV, RHR, readiness, and manually logged sleep nights for a date range (max 90 days).",
    z.object({ from: isoDate, to: isoDate }),
    async ({ from, to }: { from: string; to: string }) => {
      assertValidRange(from, to);
      const reach = nightReach(from, to);
      const [days, typed, zone] = await Promise.all([
        mergedDays(ctx.admin, ctx.userId, reach.from, reach.to), listManualSleep(ctx.admin, ctx.userId, reach.from, reach.to),
        storedZone(ctx, "mcp get_sleep"),
      ]);
      return { nights: nightsIn(days, typed, zone, from, to).map(({ date, minutes, manual, body }) => ({
        date, minutes: nightMinutes({ minutes, manual }), hrv: body?.hrv_sdnn ?? null, rhr: body?.resting_heart_rate ?? null, readiness: body?.readiness_score ?? null, manual })) };
    });
  reg("get_dynamic_nutrition", "Read Liquid Dynamic Nutrition",
    "Read-only Liquid Dynamic Nutrition calculation for a date (defaults to account today).",
    z.object({ date: isoDate.optional() }),
    async ({ date }: { date?: string }) => {
      if (date !== undefined && !isCalendarDate(date)) {
        throw new HttpError(400, "invalid_arguments", "Ask with a real calendar date, YYYY-MM-DD.");
      }
      const now = new Date();
      const day = await storedDay(ctx, "mcp get_dynamic_nutrition", now);
      return dynamicNutritionFor(ctx.admin, ctx.userId, { date: date ?? day.date, today: day.date, zone: day.zone ?? "UTC", now });
    });
  reg("log_workout", "Log a workout",
    "Record a manual workout idempotently using a required requestId, modality, ISO start/end timestamps, and optional tz/activeKcal/rpe/notes.",
    z.object({
      requestId: z.string().min(1).max(100), modality: z.enum(WORKOUT_MODALITIES),
      title: z.string().trim().min(1).max(120).nullable().optional(),
      start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }),
      tz: ianaTimeZoneSchema.optional(), activeKcal: z.number().min(0).max(10000).nullable().optional(),
      rpe: z.number().int().min(1).max(10).nullable().optional(), notes: z.string().trim().max(500).nullable().optional(),
    }),
    async (args: Record<string, unknown>) => {
      const requestIdCheck = z.string().min(1).max(100).safeParse(args.requestId);
      if (!requestIdCheck.success) throw new HttpError(400, "invalid_arguments", "requestId is required (1-100 characters).");
      const tz = (args.tz as string | undefined) ?? await storedZone(ctx, "mcp log_workout");
      const parsed = workoutCreateSchema.safeParse({ ...args, requestId: requestIdCheck.data, tz });
      if (!parsed.success) throw new HttpError(400, "invalid_arguments", parsed.error.issues[0]?.message ?? "Invalid workout.");
      return { workout: await createWorkout(ctx.admin, ctx.userId, parsed.data) };
    });
  reg("log_sleep", "Log a sleep night",
    "Record a manual sleep night idempotently using requestId, ISO start/end timestamps, and optional tz/quality/notes.",
    z.object({
      requestId: z.string().min(1).max(100),
      start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }),
      tz: ianaTimeZoneSchema.optional(), quality: z.number().int().min(1).max(5).nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
    }),
    async (args: Record<string, unknown>) => {
      const tz = (args.tz as string | undefined) ?? await storedZone(ctx, "mcp log_sleep");
      const parsed = sleepCreateSchema.safeParse({ ...args, tz });
      if (!parsed.success) throw new HttpError(400, "invalid_arguments", parsed.error.issues[0]?.message ?? "Invalid sleep entry.");
      return { sleep: await createManualSleep(ctx.admin, ctx.userId, parsed.data) };
    });
}

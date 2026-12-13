/**
 * Liquid Dynamic Nutrition on the server (Lane 4): gathers the engine's inputs for one account and
 * one date and runs lib/nutrition/liquid-dynamic.ts. Reads only, through the caller's RLS client
 * with an explicit owner filter; it never writes a target revision or any cached target.
 *
 * Fails closed on eligibility: a failed read of the account's health answers is `unknown`, which
 * the engine turns into `held`. Every other failed read throws (the route answers 5xx), so the card
 * never shows an adjustment built on a guess.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { addIsoDays } from "@/lib/server/account-day";
import { isQualifiedDay, type IntakeDay } from "@/lib/expenditure";
import { intakeDays } from "@/lib/server/expenditure-intake";
import { mergedDays } from "@/lib/server/health-daily";
import { readIntakeWindow } from "@/lib/server/intake-window";
import { fetchAllRows } from "@/lib/server/paged-read";
import { readTargetEligibility } from "@/lib/server/target-eligibility";
import { activeProfile } from "@/lib/server/targets";
import { listManualSleep, listWorkouts } from "@/lib/server/workouts";
import { localDateOf } from "@/lib/health/daily";
import { categoryFor } from "@/lib/targets";
import { targetRevisionFromProfile } from "@/lib/targets/revision";
import { dayTypeFor } from "@/lib/plan";
import { computeLiquidDynamicNutrition, WEEKLY_ROLL_DAYS } from "@/lib/nutrition/liquid-dynamic";
import {
  LIQUID_MODES, type LiquidActiveEnergy, type LiquidDynamicResult, type LiquidEligibility,
  type LiquidMode, type LiquidPreferences, type LiquidRecentDay,
} from "@/lib/nutrition/liquid-dynamic-types";
import type { DayType } from "@/lib/types";

export const DEFAULT_PREFERENCES: LiquidPreferences = { enabled: false, mode: "balanced", weeklyRebalance: true };
/** Days of history behind the usual-activity figure, and how many must carry a number. */
export const ACTIVITY_BASELINE_DAYS = 14;
export const ACTIVITY_BASELINE_MIN_DAYS = 5;
const POLICY_VERSION = "liquid-1";
/** Only native HealthKit active energy is trusted as real intervals; any other source is a day total. */
const INTERVAL_SOURCE = "apple_healthkit";

type PrefsRow = { enabled: boolean; mode: string; weekly_rebalance: boolean } | null;

function missingTable(error: { code?: string }): boolean {
  return error.code === "42P01" || error.code === "PGRST205";
}

export async function readPreferences(client: SupabaseClient, userId: string): Promise<LiquidPreferences> {
  const { data, error } = await client.from("dynamic_nutrition_preferences")
    .select("enabled, mode, weekly_rebalance").eq("user_id", userId).maybeSingle();
  if (error) {
    if (missingTable(error)) throw new HttpError(503, "unavailable", "Daily adjustments are not available yet.");
    throw new Error(`dynamic_nutrition_preferences read: ${error.message}`);
  }
  const row = data as PrefsRow;
  if (!row) return DEFAULT_PREFERENCES;
  const mode = (LIQUID_MODES as readonly string[]).includes(row.mode) ? row.mode as LiquidMode : "balanced";
  return { enabled: row.enabled === true, mode, weeklyRebalance: row.weekly_rebalance !== false };
}

export async function writePreferences(client: SupabaseClient, userId: string, prefs: LiquidPreferences):
    Promise<LiquidPreferences> {
  const { error } = await client.from("dynamic_nutrition_preferences").upsert({
    user_id: userId, enabled: prefs.enabled, mode: prefs.mode, weekly_rebalance: prefs.weeklyRebalance,
    policy_version: POLICY_VERSION, updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) {
    if (missingTable(error)) throw new HttpError(503, "unavailable", "Daily adjustments are not available yet.");
    throw new Error(`dynamic_nutrition_preferences write: ${error.message}`);
  }
  return prefs;
}

async function eligibilityOf(client: SupabaseClient, userId: string, date: string): Promise<LiquidEligibility> {
  try {
    const e = await readTargetEligibility(client, userId, date);
    return { status: "ok", paceAllowed: e.holds.length === 0, isMinor: e.minor };
  } catch {
    return { status: "unknown" };
  }
}

async function dayTypeOn(client: SupabaseClient, userId: string, date: string, weekdays: number[]):
    Promise<"training" | "rest"> {
  const { data, error } = await client.from("plan_days").select("day_type_override")
    .eq("user_id", userId).eq("local_date", date).maybeSingle();
  if (error) throw new Error(`plan_days read: ${error.message}`);
  const override = (data as { day_type_override: DayType | null } | null)?.day_type_override ?? undefined;
  return categoryFor(dayTypeFor(date, override, { trainingWeekdays: weekdays }));
}

type EnergyRow = { id: string; start_time: string; end_time: string; tz: string;
  health_sources: { kind: string } | null };

async function activeEnergyWindows(client: SupabaseClient, userId: string, date: string, zone: string,
  kcal: number | null): Promise<LiquidActiveEnergy> {
  const fromUtc = `${addIsoDays(date, -1)}T00:00:00Z`;
  const toUtc = `${addIsoDays(date, 2)}T00:00:00Z`;
  const data = await fetchAllRows<EnergyRow>((from, to) => client.from("health_samples")
    .select("id, start_time, end_time, tz, health_sources(kind)")
    .eq("user_id", userId).eq("type", "active_energy")
    .gte("start_time", fromUtc).lt("start_time", toUtc)
    .order("start_time", { ascending: true }).order("id", { ascending: true })
    .range(from, to) as PromiseLike<{ data: EnergyRow[] | null; error: { message: string } | null }>);
  const rows = data.filter((r) => localDateOf(r.start_time, r.tz || zone) === date);
  // A day total (Oura, a folded export day) says nothing about WHEN the energy was spent, so it
  // covers every workout window: a session is never added on top of it.
  if (rows.some((r) => r.health_sources?.kind !== INTERVAL_SOURCE)) {
    return { kcal, coverage: "whole_day", windows: [] };
  }
  return { kcal, coverage: "intervals", windows: rows.map((r) => ({ start: r.start_time, end: r.end_time })) };
}

/**
 * Only historical days with complete day evidence count toward the 7-day weekly roll: marked
 * complete or full energy coverage (>= 0.95) with >= 1000 kcal (matching `isQualifiedDay`) and no
 * recipe-partial items. A single 420 kcal logged meal never triggers a +150 kcal weekly roll.
 */
export function qualifiedWeeklyIntakeKcal(
  day: IntakeDay | undefined,
  partial: boolean,
  asOf: string,
  marksStartedOn: string | null,
): number | null {
  if (!day || partial) return null;
  return isQualifiedDay(day, asOf, marksStartedOn) ? day.kcal : null;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const MINUTE_MS = 60_000;

/** The earliest instant whose local calendar date in `zone` is `date` (handles 23 h / 25 h and midnight DST). */
function localDayStartMs(date: string, zone: string): number {
  const utcMidnight = Date.parse(`${date}T00:00:00Z`);
  let lo = utcMidnight - 15 * 60 * MINUTE_MS;
  let hi = utcMidnight + 15 * 60 * MINUTE_MS;
  while (hi - lo > MINUTE_MS) {
    const mid = lo + Math.floor((hi - lo) / (2 * MINUTE_MS)) * MINUTE_MS;
    if (localDateOf(new Date(mid).toISOString(), zone) < date) lo = mid;
    else hi = mid;
  }
  return hi;
}

/** How much of `date` has passed at `now` in `zone`: 1 for a past date, 0 for a future one. */
export function dayProgress(date: string, zone: string, now: Date): number {
  const today = localDateOf(now.toISOString(), zone);
  if (date < today) return 1;
  if (date > today) return 0;
  const start = localDayStartMs(date, zone);
  const end = localDayStartMs(addIsoDays(date, 1), zone);
  if (!(end > start)) return 0;
  return Math.min(1, Math.max(0, (now.getTime() - start) / (end - start)));
}

export async function dynamicNutritionFor(client: SupabaseClient, userId: string,
  opts: { date: string; today: string; zone: string; now: Date }): Promise<LiquidDynamicResult> {
  const { date, zone, now } = opts;
  const historyFrom = addIsoDays(date, -ACTIVITY_BASELINE_DAYS);
  const weekFrom = addIsoDays(date, -WEEKLY_ROLL_DAYS);
  const weekTo = addIsoDays(date, -1);
  // Never evaluate minor eligibility against a future date (e.g. ?date=2035-01-01).
  const eligibilityDate = date < opts.today ? date : opts.today;
  const [profile, preferences, eligibility, health, workouts, manualSleep, intake, qualified, settingsRow] = await Promise.all([
    activeProfile(client, userId, date),
    readPreferences(client, userId),
    eligibilityOf(client, userId, eligibilityDate),
    mergedDays(client, userId, historyFrom, date),
    listWorkouts(client, userId, date, date),
    listManualSleep(client, userId, weekFrom, date),
    readIntakeWindow(client, userId, { from: weekFrom, to: weekTo }, { today: opts.today }),
    intakeDays(client, userId, weekFrom, weekTo),
    client.from("user_settings").select("day_marks_started_on").eq("user_id", userId).maybeSingle(),
  ]);
  if (settingsRow.error) throw new Error(`user_settings read: ${settingsRow.error.message}`);
  const marksStartedOn = (settingsRow.data as { day_marks_started_on?: string | null } | null)?.day_marks_started_on ?? null;
  const revision = profile ? targetRevisionFromProfile(profile) : null;
  const dayType = revision ? await dayTypeOn(client, userId, date, revision.inputs.trainingWeekdays) : "training";
  const todayRow = health.find((d) => d.local_date === date);
  const energy = await activeEnergyWindows(client, userId, date, zone, todayRow?.active_kcal ?? null);

  const prior = health.filter((d) => d.local_date < date && d.active_kcal !== null).map((d) => d.active_kcal as number);
  const manualByDate = new Map(manualSleep.map((s) => [s.localDate, s.minutes]));
  const intakeByDate = new Map(intake.map((d) => [d.date, d]));
  const qualifiedByDate = new Map(qualified.map((d) => [d.date, d]));
  const recentDays: LiquidRecentDay[] = health.filter((d) => d.local_date >= weekFrom)
    .map((d) => {
      const eaten = intakeByDate.get(d.local_date);
      const intakeKcal = qualifiedWeeklyIntakeKcal(
        qualifiedByDate.get(d.local_date),
        eaten ? eaten.kcal.partial : true,
        opts.today,
        marksStartedOn,
      );
      return { date: d.local_date, activeKcal: d.active_kcal, steps: d.steps,
        // A device night wins; a hand-logged one fills a night no device saw.
        sleepMinutes: d.sleep_minutes ?? manualByDate.get(d.local_date) ?? null,
        hrv: d.hrv_sdnn, rhr: d.resting_heart_rate, readiness: d.readiness_score,
        intakeKcal,
        targetKcal: eaten?.target?.kcal ?? null };
    });

  return computeLiquidDynamicNutrition({
    date, asOf: now.toISOString(),
    baseline: revision ? {
      macros: revision[dayType], floors: revision.floors ? { kcalMin: revision.floors.kcalMin,
        proteinGMin: revision.floors.proteinGMin, fatGMin: revision.floors.fatGMin,
        carbGMin: revision.floors.carbGMin } : null,
      pins: revision.pins, goal: revision.inputs.goal } : null,
    dayType, eligibility, preferences,
    todayWorkouts: workouts.map((w) => ({ id: w.id, modality: w.modality, start: w.start, end: w.end,
      activeKcal: w.activeKcal, rpe: w.rpe, source: w.source,
      ...(w.unlinkedWorkoutIds ? { unlinkedWorkoutIds: w.unlinkedWorkoutIds } : {}) })),
    todayActiveEnergy: energy,
    recentDays,
    baselineActivityKcal: prior.length >= ACTIVITY_BASELINE_MIN_DAYS ? Math.round(median(prior)) : null,
    dayProgressFraction: dayProgress(date, zone, now),
  });
}

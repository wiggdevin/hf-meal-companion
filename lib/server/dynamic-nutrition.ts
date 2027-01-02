import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { addIsoDays } from "@/lib/server/account-day";
import { isQualifiedDay, type IntakeDay } from "@/lib/expenditure";
import { intakeDays } from "@/lib/server/expenditure-intake";
import { mergedDays } from "@/lib/server/health-daily";
import { readIntakeWindow } from "@/lib/server/intake-window";
import { fetchAllRows } from "@/lib/server/paged-read";
import { isMissingTable, readUserSettings } from "@/lib/server/query-helpers";
import { readTargetEligibility } from "@/lib/server/target-eligibility";
import { activeProfile } from "@/lib/server/targets";
import { categoryFor } from "@/lib/targets";
import { listManualSleep, listWorkouts } from "@/lib/server/workouts";
import { filedNights, nightMinutes, nightReach } from "@/lib/health/night";
import { isHourlyTotal, localDateOf, reconcileHourlyTotals } from "@/lib/health/daily";
import { targetRevisionFromProfile } from "@/lib/targets/revision";
import { dayTypeFor } from "@/lib/plan";
import { computeLiquidDynamicNutrition, WEEKLY_ROLL_DAYS } from "@/lib/nutrition/liquid-dynamic";
import { LIQUID_MODES, type LiquidActiveEnergy, type LiquidDynamicResult, type LiquidEligibility, type LiquidMode,
  type LiquidPreferences } from "@/lib/nutrition/liquid-dynamic-types";
import type { DayType } from "@/lib/types";

export const DEFAULT_PREFERENCES: LiquidPreferences = { enabled: false, mode: "balanced", weeklyRebalance: true };
export const ACTIVITY_BASELINE_DAYS = 14;
export const ACTIVITY_BASELINE_MIN_DAYS = 5;
const MINUTE_MS = 60_000;
function prefsError(op: string, error: { code?: string; message: string }): never {
  if (isMissingTable(error)) throw new HttpError(503, "unavailable", "Daily adjustments are not available yet.");
  throw new Error(`dynamic_nutrition_preferences ${op}: ${error.message}`);
}
export async function readPreferences(client: SupabaseClient, userId: string): Promise<LiquidPreferences> {
  const { data, error } = await client.from("dynamic_nutrition_preferences")
    .select("enabled, mode, weekly_rebalance").eq("user_id", userId).maybeSingle();
  if (error) prefsError("read", error);
  const row = data as { enabled: boolean; mode: string; weekly_rebalance: boolean } | null;
  if (!row) return DEFAULT_PREFERENCES;
  return { enabled: row.enabled === true,
    mode: (LIQUID_MODES as readonly string[]).includes(row.mode) ? row.mode as LiquidMode : "balanced",
    weeklyRebalance: row.weekly_rebalance !== false };
}
export async function writePreferences(client: SupabaseClient, userId: string, prefs: LiquidPreferences) {
  const { error } = await client.from("dynamic_nutrition_preferences").upsert({
    user_id: userId, enabled: prefs.enabled, mode: prefs.mode, weekly_rebalance: prefs.weeklyRebalance,
    policy_version: "liquid-1", updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) prefsError("write", error);
  return prefs;
}
async function eligibilityOf(client: SupabaseClient, userId: string, date: string): Promise<LiquidEligibility> {
  try { const e = await readTargetEligibility(client, userId, date); return { status: "ok", paceAllowed: e.holds.length === 0, isMinor: e.minor }; }
  catch { return { status: "unknown" }; }
}
async function activeEnergyWindows(client: SupabaseClient, userId: string, date: string, zone: string, kcal: number | null): Promise<LiquidActiveEnergy> {
  type Row = { id: string; value: number | string; vendor_sample_id: string | null; start_time: string; end_time: string; tz: string; health_sources: { kind: string } | null };
  const data = await fetchAllRows<Row>((from, to) => client.from("health_samples")
    .select("id, value, vendor_sample_id, start_time, end_time, tz, health_sources(kind)").eq("user_id", userId).eq("type", "active_energy")
    .gte("start_time", `${addIsoDays(date, -1)}T00:00:00Z`).lt("start_time", `${addIsoDays(date, 2)}T00:00:00Z`)
    .order("start_time", { ascending: true }).order("id", { ascending: true }).range(from, to) as PromiseLike<{
      data: Row[] | null; error: { message: string } | null }>);
  const all = reconcileHourlyTotals(data, (r) => r.health_sources?.kind);
  const rows = new Set(all.filter((r) => localDateOf(r.start_time, r.tz || zone) === date));
  if ([...rows].some((r) => r.health_sources?.kind !== "apple_healthkit")) return { kcal, coverage: "whole_day", windows: [] };
  // Totals past midnight stay in: they hold the rest of a session that began on this day.
  const windows = all.filter((r) => rows.has(r) || (isHourlyTotal(r) && r.health_sources?.kind === "apple_healthkit")).map((r) => ({
    start: r.start_time, end: r.end_time, ...(isHourlyTotal(r) ? { kcal: Number(r.value) } : {}) }));
  return { kcal, coverage: "intervals", windows };
}
export const qualifiedWeeklyIntakeKcal = (day: IntakeDay | undefined, partial: boolean, asOf: string, marksStartedOn: string | null) =>
  !day || partial ? null : isQualifiedDay(day, asOf, marksStartedOn) ? day.kcal : null;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b); const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
function localDayStartMs(date: string, zone: string): number {
  const base = Date.parse(`${date}T00:00:00Z`);
  let lo = base - 15 * 60 * MINUTE_MS; let hi = base + 15 * 60 * MINUTE_MS;
  while (hi - lo > MINUTE_MS) {
    const mid = lo + Math.floor((hi - lo) / (2 * MINUTE_MS)) * MINUTE_MS;
    if (localDateOf(new Date(mid).toISOString(), zone) < date) lo = mid; else hi = mid;
  }
  return hi;
}
export function dayProgress(date: string, zone: string, now: Date): number {
  const today = localDateOf(now.toISOString(), zone);
  if (date < today) return 1;
  if (date > today) return 0;
  const start = localDayStartMs(date, zone); const end = localDayStartMs(addIsoDays(date, 1), zone);
  return end > start ? Math.min(1, Math.max(0, (now.getTime() - start) / (end - start))) : 0;
}
export async function dynamicNutritionFor(
  client: SupabaseClient, userId: string, opts: { date: string; today: string; zone: string; now: Date },
): Promise<LiquidDynamicResult> {
  const { date, zone, now } = opts;
  const weekFrom = addIsoDays(date, -WEEKLY_ROLL_DAYS);
  const weekTo = addIsoDays(date, -1);
  const reach = nightReach(weekFrom, weekTo); // The nights before the day, wherever their rows were dated.
  const [profile, preferences, eligibility, health, workouts, manualSleep, intake, qualified, settingsRow] = await Promise.all([
    activeProfile(client, userId, date), readPreferences(client, userId),
    eligibilityOf(client, userId, date < opts.today ? date : opts.today),
    mergedDays(client, userId, addIsoDays(date, -ACTIVITY_BASELINE_DAYS), reach.to),
    listWorkouts(client, userId, date, date), listManualSleep(client, userId, reach.from, reach.to),
    readIntakeWindow(client, userId, { from: weekFrom, to: weekTo }, { today: opts.today }),
    intakeDays(client, userId, weekFrom, weekTo),
    readUserSettings<{ day_marks_started_on?: string | null }>(client, userId, "day_marks_started_on"),
  ]);
  const marksStartedOn = settingsRow?.day_marks_started_on ?? null;
  const revision = profile ? targetRevisionFromProfile(profile) : null;
  let dayType: "training" | "rest" = "training";
  if (revision) {
    const { data, error } = await client.from("plan_days").select("day_type_override").eq("user_id", userId).eq("local_date", date).maybeSingle();
    if (error) throw new Error(`plan_days read: ${error.message}`);
    dayType = categoryFor(dayTypeFor(date, (data as { day_type_override: DayType | null } | null)?.day_type_override ?? undefined,
      { trainingWeekdays: revision.inputs.trainingWeekdays }));
  }
  const energy = await activeEnergyWindows(client, userId, date, zone, health.find((d) => d.local_date === date)?.active_kcal ?? null);
  const prior = health.filter((d) => d.local_date < date && d.active_kcal !== null).map((d) => d.active_kcal as number);
  const nights = filedNights(health, manualSleep, zone);
  const intakeByDate = new Map(intake.map((d) => [d.date, d]));
  const qualifiedByDate = new Map(qualified.map((d) => [d.date, d]));
  return computeLiquidDynamicNutrition({
    date, asOf: now.toISOString(),
    baseline: revision ? {
      macros: revision[dayType],
      floors: revision.floors ? { kcalMin: revision.floors.kcalMin, proteinGMin: revision.floors.proteinGMin,
        fatGMin: revision.floors.fatGMin, carbGMin: revision.floors.carbGMin } : null,
      pins: revision.pins, goal: revision.inputs.goal,
    } : null,
    dayType, eligibility, preferences,
    todayWorkouts: workouts.map((w) => ({ id: w.id, modality: w.modality, start: w.start, end: w.end,
      activeKcal: w.activeKcal, rpe: w.rpe, source: w.source, ...(w.unlinkedWorkoutIds ? { unlinkedWorkoutIds: w.unlinkedWorkoutIds } : {}) })),
    todayActiveEnergy: energy,
    recentDays: health.filter((d) => d.local_date >= weekFrom && d.local_date <= date).map((d) => {
      const eaten = intakeByDate.get(d.local_date);
      return { date: d.local_date, activeKcal: d.active_kcal, steps: d.steps,
        sleepMinutes: nightMinutes(nights.get(d.local_date)), shortestSleepMinutes: nights.get(d.local_date)?.shortest ?? null,
        hrv: d.hrv_sdnn, rhr: d.resting_heart_rate, readiness: d.readiness_score,
        hrvSource: d.provenance.hrv_sdnn?.kind, rhrSource: d.provenance.resting_heart_rate?.kind,
        intakeKcal: qualifiedWeeklyIntakeKcal(qualifiedByDate.get(d.local_date), eaten ? eaten.kcal.partial : true, opts.today, marksStartedOn),
        targetKcal: eaten?.target?.kcal ?? null };
    }),
    baselineActivityKcal: prior.length >= ACTIVITY_BASELINE_MIN_DAYS ? Math.round(median(prior)) : null,
    dayProgressFraction: dayProgress(date, zone, now),
  });
}

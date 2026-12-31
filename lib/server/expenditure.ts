import type { SupabaseClient } from "@supabase/supabase-js";
import { summarizeActivity, ACTIVITY_BASELINE_DAYS, ACTIVITY_CURRENT_DAYS } from "@/lib/activity/summary";
import { healthTimeZone, type DailyHealthRow } from "@/lib/health/contract";
import { profileTdeeFor, seedFor, type SeedSource } from "@/lib/server/profile-tdee";
import { accountDay } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { intakeDays } from "@/lib/server/expenditure-intake";
import { numOrNull, readUserSettings } from "@/lib/server/query-helpers";
import { ENGINE_VERSION, estimateExpenditure, fromDayNumber, startingRange, toDayNumber, type ExpenditureResult, type WeighIn } from "@/lib/expenditure";
import { WEIGHT_TREND_SERIES_DAYS, type ExpenditureResponse } from "@/lib/api-types";

export const HISTORY_DAYS = 1825;
export type WeighInsPort = (client: SupabaseClient, userId: string, from: string, to: string) => Promise<WeighIn[]>;
export type ActivityDaysPort = (client: SupabaseClient, userId: string, from: string, to: string) => Promise<DailyHealthRow[]>;
export type EstimateDeps = { weighIns?: WeighInsPort; activityDays?: ActivityDaysPort; timeZone?: string };
export type StoredEstimate = ExpenditureResult & { seedSource?: SeedSource | null };
export const HELD_WITHOUT_PROFILE_REASON = "Finish your profile — the estimate starts from your own numbers";
export const heldWithoutProfile = (): ExpenditureResult => ({
  status: "held", phase: "starting", tdeeKcal: null, tdeeLowKcal: null, tdeeHighKcal: null,
  dataWeight: 0, proposalEligible: false, reviewFlag: null, fluidCycleDays: null,
  observedShortKcal: null, observedLongKcal: null, weightTrendKg: null, intakeAvgKcal: null,
  intakeCompleteness: 0, weighInCompleteness: 0, qualifiedDays: 0, weighInCount: 0,
  confidence: 0, reason: HELD_WITHOUT_PROFILE_REASON, engineVersion: ENGINE_VERSION, learningDaysRemaining: 21,
});
export const timeZoneFor = async (admin: SupabaseClient, userId: string): Promise<string> =>
  healthTimeZone(null, (await readUserSettings<{ time_zone?: string | null }>(admin, userId, "time_zone"))?.time_zone ?? null, process.env.HEALTH_TZ);

export async function runEstimate(admin: SupabaseClient, userId: string, asOf: string, deps?: EstimateDeps): Promise<ExpenditureResult> {
  const port = deps?.weighIns;
  if (!port) throw new HttpError(503, "unavailable", "No weigh-ins port installed — Phase 5 health data is not on this deployment.");
  const seed = await seedFor(admin, userId, asOf);
  if (!seed) { const held = heldWithoutProfile(); await upsertEstimate(admin, userId, asOf, held); return held; }
  const from = fromDayNumber(toDayNumber(asOf) - HISTORY_DAYS);
  const activityFrom = fromDayNumber(toDayNumber(asOf) - ACTIVITY_CURRENT_DAYS - ACTIVITY_BASELINE_DAYS);
  const [intake, weighIns, settingsRow, activityRows] = await Promise.all([
    intakeDays(admin, userId, from, asOf), port(admin, userId, from, asOf),
    readUserSettings<{ day_marks_started_on?: string | null }>(admin, userId, "day_marks_started_on"),
    deps?.activityDays ? deps.activityDays(admin, userId, activityFrom, asOf) : [],
  ]);
  const startedRaw = settingsRow?.day_marks_started_on;
  const result: StoredEstimate = {
    ...estimateExpenditure({ asOf, intake, weighIns, seedKcal: seed.tdeeKcal, bmrKcal: seed.bmrKcal,
      marksStartedOn: typeof startedRaw === "string" ? startedRaw.slice(0, 10) : null,
      activityContext: summarizeActivity(activityRows, asOf, healthTimeZone(null, deps?.timeZone, process.env.HEALTH_TZ)) }),
    seedSource: seed.source,
  };
  await upsertEstimate(admin, userId, asOf, result);
  return result;
}
export async function upsertEstimate(admin: SupabaseClient, userId: string, localDate: string, result: StoredEstimate): Promise<string> {
  const { data, error } = await admin.rpc("upsert_expenditure_estimate", {
    p_user_id: userId,
    p_row: {
      local_date: localDate, status: result.status, tdee_kcal: result.tdeeKcal, weight_trend_kg: result.weightTrendKg,
      intake_avg_kcal: result.intakeAvgKcal, intake_completeness: result.intakeCompleteness, qualified_days: result.qualifiedDays,
      weigh_in_count: result.weighInCount, confidence: result.confidence, reason: result.reason, engine_version: result.engineVersion,
      activity_context: result.activityContext ?? null, learning_days_remaining: result.learningDaysRemaining, phase: result.phase,
      tdee_low_kcal: result.tdeeLowKcal, tdee_high_kcal: result.tdeeHighKcal, data_weight: result.dataWeight,
      seed_source: result.seedSource ?? null, proposal_eligible: result.proposalEligible,
      review_flag: result.reviewFlag, fluid_cycle_days: result.fluidCycleDays,
    },
  });
  if (error) throw error;
  return String(data);
}
/** One value for each day up to the newest estimate, so that a place in the list is a date: a night without an estimate is a gap. */
export async function weightTrendSeries(client: SupabaseClient, userId: string): Promise<(number | null)[]> {
  const { data, error } = await client.from("expenditure_estimates").select("local_date, weight_trend_kg")
    .eq("user_id", userId).order("local_date", { ascending: false }).limit(WEIGHT_TREND_SERIES_DAYS);
  if (error) throw error;
  const kg = new Map((data ?? []).map((r: Record<string, unknown>) => [toDayNumber(String(r.local_date).slice(0, 10)), numOrNull(r.weight_trend_kg)]));
  if (!kg.size) return [];
  const last = Math.max(...kg.keys()), first = Math.max(Math.min(...kg.keys()), last + 1 - WEIGHT_TREND_SERIES_DAYS);
  return Array.from({ length: last - first + 1 }, (_, i) => kg.get(first + i) ?? null);
}
/** `readToday` dates an account that has no estimate yet. */
export async function latestEstimate(client: SupabaseClient, userId: string,
  readToday = async () => (await accountDay(client, userId, { purpose: "latestEstimate" })).date): Promise<ExpenditureResponse> {
  const { data, error } = await client.from("expenditure_estimates")
    .select("local_date, status, tdee_kcal, weight_trend_kg, intake_completeness, qualified_days, weigh_in_count, confidence, reason, engine_version, activity_context, learning_days_remaining, phase, tdee_low_kcal, tdee_high_kcal, data_weight, seed_source, proposal_eligible, review_flag, fluid_cycle_days")
    .eq("user_id", userId).order("local_date", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  const today = data ? null : await readToday();
  const profileTdeeKcal = await profileTdeeFor(client, userId, data?.local_date ?? today);
  if (!data && profileTdeeKcal === null) {
    const { intakeAvgKcal, weighInCompleteness, ...held } = heldWithoutProfile();
    void intakeAvgKcal; void weighInCompleteness;
    return { ...held, localDate: today as string, profileTdeeKcal };
  }
  if (!data) {
    return {
      status: "burn_in", localDate: today as string, tdeeKcal: null, weightTrendKg: null, confidence: 0,
      intakeCompleteness: 0, qualifiedDays: 0, weighInCount: 0,
      reason: "Starting estimate — learning from your days, 0 of 14 counted",
      engineVersion: ENGINE_VERSION, profileTdeeKcal, learningDaysRemaining: 21, phase: "starting",
      ...(profileTdeeKcal === null ? {} : startingRange(profileTdeeKcal)), dataWeight: 0, proposalEligible: false, reviewFlag: null,
    };
  }
  return {
    status: data.status as ExpenditureResponse["status"], localDate: String(data.local_date).slice(0, 10),
    tdeeKcal: numOrNull(data.tdee_kcal), weightTrendKg: numOrNull(data.weight_trend_kg),
    confidence: Number(data.confidence ?? 0), intakeCompleteness: Number(data.intake_completeness ?? 0),
    qualifiedDays: Number(data.qualified_days ?? 0), weighInCount: Number(data.weigh_in_count ?? 0),
    reason: (data.reason as string | null) ?? null, engineVersion: String(data.engine_version ?? ENGINE_VERSION),
    activityContext: (data.activity_context as ExpenditureResponse["activityContext"]) ?? undefined,
    profileTdeeKcal, phase: (data.phase as ExpenditureResponse["phase"]) ?? null,
    tdeeLowKcal: numOrNull(data.tdee_low_kcal), tdeeHighKcal: numOrNull(data.tdee_high_kcal),
    dataWeight: numOrNull(data.data_weight), seedSource: (data.seed_source as ExpenditureResponse["seedSource"]) ?? null,
    proposalEligible: (data.proposal_eligible as boolean | null) ?? null,
    reviewFlag: (data.review_flag as ExpenditureResponse["reviewFlag"]) ?? null, fluidCycleDays: numOrNull(data.fluid_cycle_days),
    ...(data.learning_days_remaining == null ? {} : { learningDaysRemaining: Number(data.learning_days_remaining) }),
  };
}

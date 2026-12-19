/** GET|POST /api/jobs/weekly-proposal — Sunday cron generating one idempotent target proposal per user-week. */
import type { TargetProfile } from "@/lib/api-types";
import { blockedFrom, type ExpenditureResult } from "@/lib/expenditure";
import { paceAllowed } from "@/lib/profile/rate-eligibility";
import { buildProposal } from "@/lib/proposal";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, readAccountZoneStrict, resolveAccountDay } from "@/lib/server/account-day";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { runEstimate, timeZoneFor, upsertEstimate } from "@/lib/server/expenditure";
import { mergedDays, weighInsKg } from "@/lib/server/health-daily";
import { utcDate } from "@/lib/server/job-cursor";
import { cronSecretOk, DEFAULT_TZ, weekJustEnding } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { readTargetEligibility } from "@/lib/server/target-eligibility";
import { activeProfile } from "@/lib/server/targets";
import { assertCronSecret, runAccountSweepJob, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const WEEK_START_RE = /^\d{4}-\d{2}-\d{2}$/;

async function writeProposal(
  admin: ReturnType<typeof adminClient>, userId: string, weekStart: string,
  estimate: ExpenditureResult, active: TargetProfile, asOf: string,
): Promise<"proposed" | "none"> {
  const eligibility = await readTargetEligibility(admin, userId, asOf);
  if (eligibility.minor) return "none";
  const held = Number(active.goal_rate_bp_week ?? 0) !== 0 && !paceAllowed(eligibility)
    ? { ...active, goal_rate_bp_week: 0 } : active;
  const built = buildProposal({ estimate, active: held });
  if (built.kind === "blocked") {
    await upsertEstimate(admin, userId, asOf, blockedFrom(estimate, built.reason));
    return "none";
  }
  if (built.kind === "none") return "none";
  const { data: est } = await admin.from("expenditure_estimates").select("id")
    .eq("user_id", userId).eq("local_date", asOf).maybeSingle();
  const { data, error } = await admin.rpc("write_target_proposal", {
    p_user_id: userId, p_week_start: weekStart, p_based_on_estimate_id: est?.id ?? null,
    p_proposed: built.proposed, p_base_target_profile_id: active.id,
  });
  if (error) throw error;
  return data ? "proposed" : "none";
}

async function weekStartOverride(req: Request): Promise<string | null> {
  try {
    const weekStart = ((await req.clone().json()) as { weekStart?: unknown } | null)?.weekStart;
    return typeof weekStart === "string" && WEEK_START_RE.test(weekStart) ? weekStart : null;
  } catch {
    return null;
  }
}

export async function POST(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:weekly-proposal", 10, 3600);
    if (!process.env.ESTIMATOR_ENABLED) throw new HttpError(503, "unavailable", "ESTIMATOR_ENABLED is off");
    const admin = adminClient();
    const requestedWeekStart = await weekStartOverride(req);
    return runAccountSweepJob({
      admin, job: "weekly-proposal", startedAt, concurrency: 6, restart: req.method === "POST",
      period: requestedWeekStart ? `week-${requestedWeekStart}` : utcDate(new Date(startedAt)),
      logLabel: "weekly proposal",
      resolveKey: async (userId, passStartedAt) => {
        const day = resolveAccountDay({
          purpose: "weekly-proposal job", now: passStartedAt,
          storedZone: await readAccountZoneStrict(admin, userId),
        });
        const weekZone = await timeZoneFor(admin, userId);
        const weekStart = requestedWeekStart ?? weekJustEnding(weekZone || DEFAULT_TZ, passStartedAt);
        return { runKey: weekStart, meta: { day, weekStart } };
      },
      work: async (userId, _now, { day, weekStart }) => {
        const estimate = await runEstimate(admin, userId, day.date, {
          weighIns: weighInsKg, activityDays: mergedDays, timeZone: day.zone ?? ACCOUNT_DAY_LAST_RESORT_ZONE,
        });
        const active = await activeProfile(admin, userId, day.date);
        const written = active ? await writeProposal(admin, userId, weekStart, estimate, active, day.date) : "none";
        return { status: "ok", detail: { status: estimate.status, written } };
      },
    });
  });
}

export const GET = POST;

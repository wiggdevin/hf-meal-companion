/** GET|POST /api/jobs/estimate — nightly cron computing per-account expenditure estimates. */
import { ACCOUNT_DAY_LAST_RESORT_ZONE, readAccountZoneStrict, resolveAccountDay } from "@/lib/server/account-day";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { runEstimate } from "@/lib/server/expenditure";
import { mergedDays, weighInsKg } from "@/lib/server/health-daily";
import { utcDate } from "@/lib/server/job-cursor";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCronSecret, runAccountSweepJob, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:estimate", 10, 3600);
    if (!process.env.ESTIMATOR_ENABLED) throw new HttpError(503, "unavailable", "ESTIMATOR_ENABLED is off");
    const startedAt = Date.now();
    const admin = adminClient();
    return runAccountSweepJob({
      admin, job: "estimate", period: utcDate(new Date(startedAt)), restart: req.method === "POST",
      startedAt, concurrency: 6, logLabel: "estimate",
      resolveKey: async (userId, passStartedAt) => {
        const day = resolveAccountDay({
          purpose: "estimate job", now: passStartedAt,
          storedZone: await readAccountZoneStrict(admin, userId),
        });
        return { runKey: day.date, meta: day };
      },
      work: async (userId, _now, day) => {
        const result = await runEstimate(admin, userId, day.date, {
          weighIns: weighInsKg, activityDays: mergedDays, timeZone: day.zone ?? ACCOUNT_DAY_LAST_RESORT_ZONE,
        });
        return { status: "ok", detail: { status: result.status } };
      },
    });
  });
}

export const GET = POST;

/** GET|POST /api/jobs/weekly-review — hourly cron reviewing accounts on local Sunday 18:00+ (at most one retry per week). */
import type { JobResponse } from "@/lib/api-types";
import { coachEnabled } from "@/lib/capabilities";
import { adminClient } from "@/lib/server/admin";
import { writeWeeklyReview } from "@/lib/server/coach";
import { BUDGET_MS, HARD_STOP_MS } from "@/lib/server/job-cursor";
import { runWithinBudget } from "@/lib/server/job-sweep";
import {
  accountZones, claimLock, cronSecretOk, inWeeklyReviewWindow, releaseLock, weeklyReviewDue, weekStartOf,
} from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCronSecret, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const JOB_NAME = "weekly-review-local";
const CONCURRENCY = 4;

async function weekLock(
  admin: ReturnType<typeof adminClient>, userId: string, weekStart: string,
): Promise<{ key: string } | { held: "done" | "busy" | "spent" }> {
  const once = { reclaimErrors: false, reclaimStale: false };
  const first = await claimLock(admin, JOB_NAME, userId, weekStart, once);
  if (first === "taken") return { key: weekStart };
  if (first !== "failed") return { held: first };
  const retryKey = `${weekStart}#retry`;
  const retry = await claimLock(admin, JOB_NAME, userId, retryKey, once);
  return retry === "taken" ? { key: retryKey } : { held: retry === "failed" ? "spent" : retry };
}

async function* dueAccounts(admin: ReturnType<typeof adminClient>, now: Date) {
  for await (const account of accountZones(admin)) {
    if (weeklyReviewDue(now, account.timeZone)) yield account;
  }
}

export async function POST(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:weekly-review", 10, 3600);
    if (!coachEnabled()) return Response.json({ ok: true, skipped: "coach_disabled" });
    const admin = adminClient();
    const out: JobResponse = { ran: 0, skipped: 0, errors: 0 };
    const now = new Date();
    const pass = await runWithinBudget({
      items: dueAccounts(admin, now), keyOf: (a) => a.userId,
      concurrency: CONCURRENCY, deadline: startedAt + BUDGET_MS, hardStop: startedAt + HARD_STOP_MS,
      work: async ({ userId, timeZone }) => {
        const weekStart = weekStartOf(now, timeZone);
        let lockKey: string | null = null;
        try {
          const lock = await weekLock(admin, userId, weekStart);
          if (!("key" in lock)) {
            if (inWeeklyReviewWindow(now, timeZone)) out.skipped += 1;
            return;
          }
          lockKey = lock.key;
          const result = await writeWeeklyReview(admin, userId, weekStart);
          await releaseLock(admin, JOB_NAME, userId, lockKey, "ok", result);
          if (result.duplicate || "skipped" in result) out.skipped += 1;
          else out.ran += 1;
        } catch (e) {
          if (lockKey) {
            await releaseLock(admin, JOB_NAME, userId, lockKey, "error",
              { message: e instanceof Error ? e.message : "unknown" }).catch(() => undefined);
          }
          console.error("weekly review job failed for user", { userId, error: e });
          out.errors += 1;
        }
      },
      onError: (a, error) => {
        out.errors += 1;
        console.error("weekly review job failed for user", { userId: a.userId, error });
      },
    });
    if (pass.listError !== undefined) throw pass.listError;
    if (!pass.complete) {
      out.incomplete = true;
      console.warn("weekly review stopped at its budget; the next hourly fire continues", { started: pass.started });
    }
    return Response.json(out);
  });
}

export const GET = POST;

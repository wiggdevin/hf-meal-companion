/** GET|POST /api/jobs/reminders — every minute: sends the reminders that people asked for and that are due now (docs/specs/reminders.md). */
import { adminClient } from "@/lib/server/admin";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { sendDueReminders } from "@/lib/server/reminder-sender";
import { vapidKeys } from "@/lib/server/vapid";
import { assertCronSecret, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function run(req: Request): Promise<Response> {
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:reminders", 120, 3600);
    // Without the key nobody can turn reminders on, so nothing waits here.
    const keys = vapidKeys();
    if (!keys) return Response.json({ on: false });
    // The services want to know whose messages these are, and Apple takes nothing from a server that does not say it.
    const site = `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || new URL(req.url).host}`;
    return Response.json({ on: true, ...(await sendDueReminders(adminClient(), keys, { site })) });
  });
}

export const GET = run;
export const POST = run;

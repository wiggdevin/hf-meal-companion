/** GET|POST /api/jobs/onboarding-events-purge — daily bounded purge of onboarding_events older than 90 days. */
import { adminClient } from "@/lib/server/admin";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCronSecret, runPurgePasses, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function run(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:onboarding-events-purge", 12, 3600);
    return runPurgePasses(adminClient(), startedAt, "onboarding_events_purge", 5_000, "onboarding events purge");
  });
}

export const GET = run;
export const POST = run;

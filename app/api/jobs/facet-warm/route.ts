/** GET|POST /api/jobs/facet-warm — daily cron warming missing Eats-list food facets across accounts. */
import { adminClient } from "@/lib/server/admin";
import { warmEatsFacets } from "@/lib/server/eats-facet-warm";
import { utcDate } from "@/lib/server/job-cursor";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCronSecret, runAccountSweepJob, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:facet-warm", 10, 3600);
    return runAccountSweepJob({
      admin: adminClient(), job: "facet-warm", period: utcDate(new Date(startedAt)),
      restart: req.method === "POST", startedAt, concurrency: 4, logLabel: "facet warm",
      work: async (userId) => {
        const result = await warmEatsFacets(adminClient(), userId, { maxFoods: 40 });
        return { status: result.errors > 0 && result.warmed === 0 ? "error" : "ok", detail: result };
      },
    });
  });
}

export const GET = POST;

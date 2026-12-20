/** GET|POST /api/jobs/spend-sweep — 15-minute cron reconciling expired AI spend holds and pruning history. */
import { adminClient } from "@/lib/server/admin";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCronSecret, rpcNumber, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

const BUDGET_MS = 60_000;
const PASS_MAX = 50;

async function run(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:spend-sweep", 12, 3600);
    const admin = adminClient();
    await rpcNumber(admin, "ai_spend_sweep", { p_max: PASS_MAX });
    let passes = 1;
    let remaining = await rpcNumber(admin, "ai_spend_expired_count");
    while (remaining > 0 && Date.now() - startedAt < BUDGET_MS) {
      const worked = await rpcNumber(admin, "ai_spend_sweep", { p_max: PASS_MAX });
      passes += 1;
      const left = await rpcNumber(admin, "ai_spend_expired_count");
      if (worked === 0 && left >= remaining) { remaining = left; break; }
      remaining = left;
    }
    if (remaining > 0) {
      console.warn("spend sweep stopped with expired holds left; the next run continues", { remaining, passes });
    }
    return Response.json({ passes, remaining });
  });
}

export const GET = run;
export const POST = run;

/** GET|POST /api/jobs/billing-reconcile — four times a day: compares the stored money with the provider's own list. */
import { assertCronSecret, noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { membershipEnabled } from "@/lib/billing/config";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { reconcileBilling } from "@/lib/server/billing/reconcile";
import { stripeProvider } from "@/lib/server/billing/stripe";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Asks the provider nothing new after this, so that the last answers still fit into maxDuration. */
const BUDGET_MS = 200_000;

async function run(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runNoStore(async () => {
    if (!membershipEnabled()) {
      // The schedule runs also with the switch off: that is no failed run. Everybody else learns nothing.
      if (cronSecretOk(req)) return noStoreJson({ on: false });
      throw new HttpError(404, "not_found", "No such route.");
    }
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:billing-reconcile", 12, 3600);
    const deps = { provider: stripeProvider(), admin: adminClient() };
    const report = await reconcileBilling(deps, { provider: "stripe", deadline: startedAt + BUDGET_MS });
    return noStoreJson(report, report.failed > 0 ? 500 : 200);
  });
}

export const GET = run;
export const POST = run;

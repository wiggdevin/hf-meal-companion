/** GET|POST /api/jobs/billing-events — every minute: works through the provider events that wait. */
import { assertCronSecret, noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { membershipEnabled } from "@/lib/billing/config";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { drainEvents, type EventHandler, type EventStore } from "@/lib/server/billing/drain-events";
import { claimEvents, finishEvent, retryEvent, type ClaimedEvent } from "@/lib/server/billing/event-store";
import { stripeProvider } from "@/lib/server/billing/stripe";
import { handleBillingEvent } from "@/lib/server/billing/sync";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

/** Starts no event after this. With the handler's own limit the run then ends well before maxDuration. */
const BUDGET_MS = 50_000;

/** Built before anything is claimed: with a provider setting missing, the run fails and every event keeps waiting. */
function worker(): { store: EventStore<ClaimedEvent>; handle: EventHandler<ClaimedEvent> } {
  const provider = stripeProvider();
  const admin = adminClient();
  return {
    store: {
      claim: (limit, leaseSeconds) => claimEvents(admin, { limit, leaseSeconds }),
      finish: (event, result) => (result.kind === "processed"
        ? finishEvent(admin, event, result.outcome) : retryEvent(admin, event, result.at)),
    },
    handle: (event, signal) => handleBillingEvent({ admin, provider }, event, signal),
  };
}

async function run(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runNoStore(async () => {
    if (!membershipEnabled()) throw new HttpError(404, "not_found", "No such route.");
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:billing-events", 120, 3600);
    return noStoreJson(await drainEvents({ ...worker(), deadline: startedAt + BUDGET_MS }));
  });
}

export const GET = run;
export const POST = run;

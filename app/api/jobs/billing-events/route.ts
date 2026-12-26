/** GET|POST /api/jobs/billing-events — every minute: works through the provider events that wait. */
import { assertCronSecret, noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { membershipEnabled } from "@/lib/billing/config";
import { HttpError } from "@/lib/server/auth";
import { drainEvents, type ClaimedEvent, type EventHandler, type EventStore } from "@/lib/server/billing/drain-events";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

/** Starts no event after this. With the handler's own limit the run then ends well before maxDuration. */
const BUDGET_MS = 50_000;

/** Not there yet. Until both are, the job claims nothing, so every event keeps waiting unmarked. */
const worker: { store: EventStore<ClaimedEvent>; handle: EventHandler<ClaimedEvent> } | null = null;

async function run(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runNoStore(async () => {
    if (!membershipEnabled()) throw new HttpError(404, "not_found", "No such route.");
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:billing-events", 120, 3600);
    if (!worker) return noStoreJson({ skipped: "no_handler" });
    return noStoreJson(await drainEvents({ ...worker, deadline: startedAt + BUDGET_MS }));
  });
}

export const GET = run;
export const POST = run;

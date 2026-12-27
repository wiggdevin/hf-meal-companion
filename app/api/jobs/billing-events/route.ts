/**
 * GET|POST /api/jobs/billing-events — every minute: works through the provider events that wait, then sends due emails.
 * It also ends support replies that were never confirmed.
 */
import { assertCronSecret, beforeHardStop, noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { membershipEnabled } from "@/lib/billing/config";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { drainEvents, type EventHandler, type EventStore } from "@/lib/server/billing/drain-events";
import { claimEvents, finishEvent, retryEvent, type ClaimedEvent } from "@/lib/server/billing/event-store";
import { stripeProvider } from "@/lib/server/billing/stripe";
import { handleBillingEvent } from "@/lib/server/billing/sync";
import { sendDueNotices, type NoticeReport } from "@/lib/server/delivery/notices";
import { resendSender } from "@/lib/server/delivery/resend";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { endUnconfirmedReplies } from "@/lib/server/support/reply";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

/** Starts no event after this. With the handler's own limit the run then ends well before maxDuration. */
const BUDGET_MS = 50_000;
/** Starts no email after the first, and waits for none after the second. */
const EMAIL_BUDGET_MS = 60_000;
const EMAIL_STOP_MS = 80_000;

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

/** Runs only when the events are done, and never fails the job: an email that did not go out is due again next time. */
async function emails(startedAt: number): Promise<{ emails?: NoticeReport | "failed" }> {
  try {
    const sender = resendSender();
    if (!sender) return {};
    const work = sendDueNotices({ admin: adminClient(), sender, deadline: startedAt + EMAIL_BUDGET_MS });
    return { emails: await beforeHardStop(work, startedAt + EMAIL_STOP_MS, "the email run") };
  } catch (e) {
    console.error("membership emails failed; the next run continues", { error: e instanceof Error ? e.message : "unknown" });
    return { emails: "failed" };
  }
}

/** Comes before the events, so that neither a failure there nor a missing provider setting can hold it up. Never fails the job: the next run is a minute later. */
async function supportReplies(): Promise<void> {
  try {
    const ended = await endUnconfirmedReplies(adminClient());
    if (ended > 0) console.warn("support replies were never confirmed; their cases wait for a person", { ended });
  } catch (e) {
    console.error("support replies could not be ended; the next run continues", { error: e instanceof HttpError ? e.message : "unknown" });
  }
}

async function run(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runNoStore(async () => {
    if (!membershipEnabled()) {
      // The schedule runs also with the switch off: that is no failed run. Everybody else learns nothing.
      if (cronSecretOk(req)) return noStoreJson({ on: false });
      throw new HttpError(404, "not_found", "No such route.");
    }
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:billing-events", 120, 3600);
    await supportReplies();
    const report = await drainEvents({ ...worker(), deadline: startedAt + BUDGET_MS });
    // An event that still waits can say that somebody has paid. Without it, an email could say the opposite.
    return noStoreJson(report.incomplete ? report : { ...report, ...await emails(startedAt) });
  });
}

export const GET = run;
export const POST = run;

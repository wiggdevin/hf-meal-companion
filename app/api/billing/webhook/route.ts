/**
 * POST /api/billing/webhook — signed payment events from the provider (256 KB cap). It only verifies and
 * stores; the billing job does the work. 200 means the event is durable or not for this environment.
 * Every other answer makes the provider send it again.
 */
import { membershipEnabled } from "@/lib/billing/config";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { acceptEvent } from "@/lib/server/billing/event-store";
import { stripeProvider } from "@/lib/server/billing/stripe";
import { receivePaymentEvent } from "@/lib/server/billing/webhook";
import { noStoreJson, readLimited, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 256 * 1024;

export async function POST(req: Request): Promise<Response> {
  return runNoStore(async () => {
    if (!membershipEnabled()) throw new HttpError(404, "not_available", "No such route.");
    const refused = () => new HttpError(400, "invalid_signature", "The signature does not match.");
    const signature = req.headers.get("stripe-signature");
    if (!signature) throw refused();
    // Text and back gives the same bytes for valid UTF-8. Any other body no longer matches its signature.
    const raw = Buffer.from(await readLimited(req, MAX_BYTES), "utf8");
    const provider = stripeProvider();
    const result = await receivePaymentEvent(raw, signature, {
      verifyEvent: (body, header) => provider.verifyEvent(body, header),
      accept: (event) => acceptEvent(adminClient(), "stripe", event),
    });
    if (result === "refused") throw refused();
    return noStoreJson({ received: true });
  });
}

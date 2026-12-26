/** POST /api/billing/portal — the address of the provider's page for the caller's own card, receipts and cancellation. */
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";
import { membershipEnabled } from "@/lib/billing/config";
import type { BillingProvider } from "@/lib/billing/contracts";
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import { openPortal } from "@/lib/server/billing/portal";
import { stripeProvider } from "@/lib/server/billing/stripe";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function signedInUser(req: Request): Promise<string> {
  try {
    return (await requireUser(req)).userId;
  } catch (e) {
    if (e instanceof HttpError && e.code === "unauthorized") throw new HttpError(401, "sign_in", "Sign in to continue.");
    throw e;
  }
}

function configuredProvider(): BillingProvider {
  try {
    return stripeProvider();
  } catch (cause) {
    throw new HttpError(502, "provider_unavailable", "Billing is not available right now. Try again.", { cause });
  }
}

/** Takes no input: the body and the query are never read, so a customer or a return address in them has no effect. */
export async function POST(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    // First of all: with membership off nothing is read, not even the session.
    if (!membershipEnabled()) throw new HttpError(404, "not_available", "Membership is not available.");
    await enforceRateLimit(`billing-portal:pre:ip:${requestIp(req)}`, 60, 60);
    const userId = await signedInUser(req);
    await enforceRateLimit(`billing-portal:${userId}`, 20, 600);
    const { url } = await openPortal({ provider: configuredProvider(), admin: adminClient() }, userId);
    return privateNoStoreJson({ url });
  });
}

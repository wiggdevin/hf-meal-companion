/** POST /api/billing/checkout — the address of the provider's payment page for a membership. */
import { z } from "zod";
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";
import { PLANS, isPaidTier } from "@/lib/billing/catalog";
import { membershipEnabled, priceForTier } from "@/lib/billing/config";
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import { startCheckout } from "@/lib/server/billing/checkout";
import { stripeProvider, type CheckoutProvider } from "@/lib/server/billing/stripe";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BODY_MAX_BYTES = 1_000;
/** Strict: an amount, a price, an account or a return address in the body is refused, not ignored. */
const Body = z.strictObject({
  tier: z.string().refine(isPaidTier).refine((tier) => PLANS[tier].offered),
  requestKey: z.uuid().transform((key) => key.toLowerCase()),
});

const notAvailable = () => new HttpError(404, "not_available", "Membership is not available.");

async function signedInUser(req: Request): Promise<string> {
  try {
    return (await requireUser(req)).userId;
  } catch (e) {
    if (e instanceof HttpError && e.code === "unauthorized") throw new HttpError(401, "sign_in", "Sign in to continue.");
    throw e;
  }
}

function configuredProvider(): CheckoutProvider {
  try {
    return stripeProvider();
  } catch (cause) {
    throw new HttpError(502, "provider_unavailable", "Checkout is not available right now. Try again.", { cause });
  }
}

export async function POST(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    // First of all: with membership off nothing is read, not even the session.
    if (!membershipEnabled()) throw notAvailable();
    await enforceRateLimit(`billing-checkout:pre:ip:${requestIp(req)}`, 60, 60);
    const userId = await signedInUser(req);
    const body = await readJson(req, Body, BODY_MAX_BYTES).catch(() => {
      throw new HttpError(400, "invalid_request", "This request is not valid.");
    });
    const priceRef = priceForTier(body.tier);
    if (priceRef === null) throw notAvailable();
    await enforceRateLimit(`billing-checkout:${userId}`, 20, 600);
    const provider = configuredProvider();
    const { url } = await startCheckout(
      { admin: adminClient(), provider, now: () => new Date() }, { userId, tier: body.tier, priceRef, requestKey: body.requestKey });
    return privateNoStoreJson({ url });
  });
}

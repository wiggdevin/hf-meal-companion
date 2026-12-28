/**
 * /api/billing/refund — the signed-in account's first payment. GET says whether it can be asked back (`RefundOffer`),
 * POST asks for it, once. Neither moves money, and neither reads the body or the query.
 */
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";
import { adminClient } from "@/lib/server/admin";
import { requireUser } from "@/lib/server/auth";
import { askRefund, assertRefundsOn, refundOffer } from "@/lib/server/billing/refunds";
import { stripeProvider } from "@/lib/server/billing/stripe";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    assertRefundsOn();
    const { userId } = await requireUser(req);
    await enforceRateLimit(`billing-refund:${userId}`, 60, 60);
    return privateNoStoreJson(await refundOffer({ admin: adminClient(), provider: stripeProvider }, userId));
  });
}

export async function POST(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    assertRefundsOn();
    const { userId } = await requireUser(req);
    await enforceRateLimit(`billing-refund-ask:${userId}`, 10, 600);
    const deps = { admin: adminClient(), provider: stripeProvider };
    await askRefund(deps, userId);
    return privateNoStoreJson(await refundOffer(deps, userId));
  });
}

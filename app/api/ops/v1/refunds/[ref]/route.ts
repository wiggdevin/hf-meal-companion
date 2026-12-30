/**
 * GET /api/ops/v1/refunds/:ref — one refund request, or null when it cannot be granted now. Asks the provider about the
 * customer's payments and subscriptions, and answers 502 without its answer. Never says who asked.
 */
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { assertRefundsOn, confirmedRefund, refundIdOf } from "@/lib/server/billing/refunds";
import { stripeProvider } from "@/lib/server/billing/stripe";
import { requireOpsKey } from "@/lib/server/ops-auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request, ctx: { params: Promise<{ ref: string }> }): Promise<Response> {
  return runNoStore(async () => {
    await requireOpsKey(req, "cases.read");
    await enforceRateLimit(`ops-refund:ip:${requestIp(req)}`, 120, 60);
    assertRefundsOn();
    const id = refundIdOf((await ctx.params).ref);
    if (id === null) throw new HttpError(400, "bad_request", "The request reference is not valid.");
    // Before the read: the answer is at least as new as this.
    const observedAt = new Date().toISOString();
    return noStoreJson({ version: 1, observedAt, request: await confirmedRefund({ admin: adminClient(), provider: stripeProvider }, id) });
  });
}

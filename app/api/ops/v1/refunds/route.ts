/**
 * GET /api/ops/v1/refunds — up to 500 open refund requests by the stored rows: which payment, how much and since when,
 * never who. Read the request itself (`/refunds/:ref`) before any money moves, because only that asks the provider.
 */
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { adminClient } from "@/lib/server/admin";
import { assertRefundsOn, openRefunds } from "@/lib/server/billing/refunds";
import { requireOpsKey } from "@/lib/server/ops-auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await requireOpsKey(req, "cases.read");
    await enforceRateLimit(`ops-refunds:ip:${requestIp(req)}`, 60, 60);
    assertRefundsOn();
    // Before the read: the list is at least as new as this.
    const observedAt = new Date().toISOString();
    const requests = await openRefunds({ admin: adminClient() });
    // The caller refuses an answer with any other field.
    return noStoreJson({ version: 1, observedAt, requests });
  });
}

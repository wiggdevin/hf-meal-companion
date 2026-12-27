/** GET /api/ops/v1/partners — referrals, customers and commission per partner up to the start of this month, no group below 10. */
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { adminClient } from "@/lib/server/admin";
import { readPartnerTotals } from "@/lib/server/business/referrals";
import { requireOpsKey } from "@/lib/server/ops-auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await requireOpsKey(req, "partners.read");
    await enforceRateLimit(`ops-partners:ip:${requestIp(req)}`, 60, 60);
    return noStoreJson(await readPartnerTotals(adminClient(), new Date()));
  });
}

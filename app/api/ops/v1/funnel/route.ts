/** GET /api/ops/v1/funnel — visits, signups, checkouts and first payments per campaign, last whole week, no group below 10. */
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { adminClient } from "@/lib/server/admin";
import { readFunnel } from "@/lib/server/business/funnel";
import { requireOpsKey } from "@/lib/server/ops-auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await requireOpsKey(req, "funnel.read");
    await enforceRateLimit(`ops-funnel:ip:${requestIp(req)}`, 60, 60);
    return noStoreJson(await readFunnel(adminClient(), new Date()));
  });
}

/** GET /api/ops/v1/cases?cursor= — support cases by last change, without their words or who wrote them. */
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { adminClient } from "@/lib/server/admin";
import { requireOpsKey } from "@/lib/server/ops-auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { listCases } from "@/lib/server/support/restricted";
import { approvedTemplates } from "@/lib/server/support/templates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await requireOpsKey(req, "cases.read");
    await enforceRateLimit(`ops-cases:ip:${requestIp(req)}`, 60, 60);
    const cursor = new URL(req.url).searchParams.get("cursor");
    return noStoreJson(await listCases(adminClient(), { cursor, templates: approvedTemplates() }));
  });
}

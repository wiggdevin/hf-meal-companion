/** GET /api/ops/v1/cases/templates — the approved reply texts with revision and hash. The same for everybody: no case and no person is in them. */
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { requireOpsKey } from "@/lib/server/ops-auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { approvedTexts } from "@/lib/server/support/templates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await requireOpsKey(req, "cases.read");
    await enforceRateLimit(`ops-case-templates:ip:${requestIp(req)}`, 60, 60);
    return noStoreJson({ version: 1, templates: approvedTexts(), observedAt: new Date().toISOString() });
  });
}

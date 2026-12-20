import type { ProposalSummary } from "@/lib/api-types";
import { listProposals } from "@/lib/server/proposals";
import { requireUser, enforceRateLimit, requestIp, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const STATUSES = new Set(["pending", "approved", "rejected"]);
export async function GET(req: Request): Promise<Response> {
  return route(async () => {
    await enforceRateLimit(`proposals:ip:${requestIp(req)}`, 60, 60, "fail_open");
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`proposals:user:${userId}`, 60, 60, "fail_open");
    const raw = new URL(req.url).searchParams.get("status");
    const status = raw && STATUSES.has(raw) ? (raw as ProposalSummary["status"]) : undefined;
    return listProposals(client, userId, status);
  });
}

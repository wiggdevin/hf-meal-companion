import { withJevBudget } from "@/lib/ai/request-budget";
import { planIdeasRequestSchema } from "@/lib/plan/chips";
import { adminClient } from "@/lib/server/admin";
import { planIdeas } from "@/lib/server/plan-ideas";
import { requireUser, readJson, enforceRateLimit, requestIp, NO_STORE, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 15;
export async function POST(req: Request): Promise<Response> {
  return withJevBudget(() => route(async () => {
    await enforceRateLimit(`plan:ideas:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`plan:ideas:user:${userId}`, 60, 60);
    const body = await readJson(req, planIdeasRequestSchema, 2048);
    const answer = await planIdeas(client, adminClient(), userId, body);
    return Response.json(answer, {
      headers: { "Cache-Control": NO_STORE, "Server-Timing": `ideas;dur=${answer.serverMs}` },
    });
  }));
}

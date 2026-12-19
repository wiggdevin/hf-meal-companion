import { inspireRequestSchema } from "@/lib/plan/inspire-types";
import { adminClient } from "@/lib/server/admin";
import { rateLimitKey } from "@/lib/server/capture-rate-limit";
import { inspire } from "@/lib/server/plan-inspire";
import { requireUser, readJson, enforceRateLimit, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 30;
export async function POST(req: Request): Promise<Response> {
  return route(async () => {
    await enforceRateLimit(rateLimitKey(req, "plan:inspire"), 30, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`plan:inspire:user:${userId}`, 20, 60);
    return inspire(adminClient(), client, userId, await readJson(req, inspireRequestSchema, 4096));
  });
}

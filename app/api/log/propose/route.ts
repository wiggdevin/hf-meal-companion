import { proposeRequestSchema } from "@/lib/capture/types";
import { adminClient } from "@/lib/server/admin";
import { DuplicateRequest, proposeDraft } from "@/lib/server/capture";
import { rateLimitKey } from "@/lib/server/capture-rate-limit";
import { requireUser, readJson, enforceRateLimit, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 30;
const MAX_BYTES = 8 * 1024;
/** POST /api/log/propose — rate limit, identity, body (§8); 409 carries aiCallId and, for a meal that is on the log, its entryId. */
export async function POST(req: Request): Promise<Response> {
  return route(async () => {
    await enforceRateLimit(rateLimitKey(req), 30, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`log:propose:user:${userId}`, 30, 60);
    const body = await readJson(req, proposeRequestSchema, MAX_BYTES);
    return proposeDraft(client, adminClient(), userId, body);
  }, {
    onError: (e) => (e instanceof DuplicateRequest
      ? Response.json({ error: e.code, message: e.message, aiCallId: e.aiCallId, entryId: e.entryId }, { status: 409 })
      : null),
  });
}

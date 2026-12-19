/** POST /api/coach/transcribe — transcribes one uploaded audio clip without saving it. */
import { adminClient } from "@/lib/server/admin";
import { requireUser } from "@/lib/server/auth";
import { transcribeAudio, transcribeRequestSchema } from "@/lib/server/coach-transcribe";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 15;

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`coach:transcribe:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId } = await requireUser(req);
    await enforceRateLimit(`coach:transcribe:user:${userId}`, 10, 60);
    await enforceRateLimit(`coach:transcribe:day:user:${userId}`, 200, 86_400);
    return Response.json(await transcribeAudio(adminClient(), userId, await readJson(req, transcribeRequestSchema, 8 * 1024)));
  });
}

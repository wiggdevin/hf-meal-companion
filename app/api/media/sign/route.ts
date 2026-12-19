import { assertGeminiAttested } from "@/lib/ai/attestation";
import { signRequestSchema } from "@/lib/capture/types";
import { adminClient } from "@/lib/server/admin";
import { signUpload } from "@/lib/server/media";
import { requireUser, readJson, enforceRateLimit, requestIp, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** POST /api/media/sign — issues a model-bound upload URL only after Gemini attestation. */
export async function POST(req: Request): Promise<Response> {
  return route(async () => {
    await enforceRateLimit(`media:sign:ip:${requestIp(req)}`, 30, 60);
    const { userId } = await requireUser(req);
    await enforceRateLimit(`media:sign:user:${userId}`, 30, 60);
    const body = await readJson(req, signRequestSchema, 1024);
    assertGeminiAttested();
    return signUpload(adminClient(), userId, body);
  });
}

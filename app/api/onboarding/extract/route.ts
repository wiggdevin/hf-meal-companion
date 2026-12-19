import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { runOnboardingExtraction } from "@/lib/server/onboarding-extract";
import { requireUser, readJson, enforceRateLimit, requestIp, privateRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const bodySchema = z.object({
  text: z.string().min(1).max(2_000),
  callsUsedThisSession: z.number().int().min(0).max(1_000),
}).strict();
export async function POST(req: Request): Promise<Response> {
  return privateRoute(async () => {
    await enforceRateLimit(`onboarding-extract:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId } = await requireUser(req);
    await enforceRateLimit(`onboarding-extract:${userId}`, 10, 60);
    const { text, callsUsedThisSession } = await readJson(req, bodySchema, 2048);
    return runOnboardingExtraction(text, new Date(), { userId, admin: adminClient(), callsUsedThisSession });
  });
}

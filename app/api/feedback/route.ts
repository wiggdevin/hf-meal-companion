/** POST /api/feedback — saves tester feedback from Settings (9 KB, 10/day/account). */
import { FEEDBACK_BODY_MAX_BYTES, FEEDBACK_DAILY_LIMIT, FEEDBACK_LOG_PREFIX, FeedbackBody } from "@/lib/feedback";
import { HttpError, requireUser } from "@/lib/server/auth";
import { recordFeedback } from "@/lib/server/feedback";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    await enforceRateLimit(`feedback:pre:ip:${requestIp(req)}`, 60, 60);
    const { userId } = await requireUser(req);
    const body = await readJson(req, FeedbackBody, FEEDBACK_BODY_MAX_BYTES);
    await enforceRateLimit(`feedback:${userId}`, FEEDBACK_DAILY_LIMIT, 86_400);
    try {
      await recordFeedback(userId, { message: body.message, screen: body.screen ?? null, appBuild: body.appBuild ?? null });
    } catch (cause) {
      throw new HttpError(503, "feedback_unavailable", "Feedback could not be saved. Try again.", { cause });
    }
    console.info(FEEDBACK_LOG_PREFIX, JSON.stringify({ userId, length: body.message.length, screen: Boolean(body.screen) }));
    return privateNoStoreJson({ status: "sent" }, 201);
  });
}

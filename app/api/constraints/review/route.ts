import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { requireUser } from "@/lib/server/auth";
import { completeRuleReview, getRuleReviewStatus } from "@/lib/server/constraints";
import { readJson } from "@/lib/server/http";
import { enforceInstanceRateLimit, enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const choices = z.record(z.string(), z.enum(["keep", "remove"]));
const request = z.object({
  baseRev: z.number().int().nonnegative(),
  choices: z.object({ allergens: choices, categories: choices }),
});

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    // W047: in-memory pre-auth guard; shared count is per account.
    await enforceInstanceRateLimit(`rule-review:pre:ip:${requestIp(req)}`, 120, 60);
    const { client, userId } = await requireUser(req);
    await enforceRateLimit(`rule-review:${userId}`, 30, 60, "fail_open");
    return Response.json(await getRuleReviewStatus(client, userId));
  });
}

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`rule-review:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId } = await requireUser(req);
    await enforceRateLimit(`rule-review:${userId}`, 30, 60);
    const body = await readJson(req, request, 8 * 1024);
    const result = await completeRuleReview(adminClient(), userId, body.baseRev, body.choices);
    if (result.status === "conflict") return Response.json(result, { status: 409 });
    return Response.json({ ...result, review: await getRuleReviewStatus(adminClient(), userId) });
  });
}

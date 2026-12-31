/** GET the constraint profile, PUT with baseRev compare-and-swap. */
import { z } from "zod";
import { constraintsPutSchema } from "@/lib/coach/types";
import { requireUser } from "@/lib/server/auth";
import { getProfile, putProfile } from "@/lib/server/constraints";
import { readJson } from "@/lib/server/http";
import { enforceInstanceRateLimit, enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { recomputeAfterHoldChange } from "@/lib/server/target-recompute";
import { runRoute } from "@/app/api/_api-route-a";

const choiceNames = z.array(z.string().min(1).max(40)).max(40);
/** Only the app's own editors send this. Other clients write whole lists, and those are the person's own. */
const editorPutSchema = z.intersection(constraintsPutSchema, z.object({
  dietChoices: z.object({ on: choiceNames, off: choiceNames, ask: z.literal(true).optional() }).optional(),
}));

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    // W047: in-memory pre-auth guard; shared count is per account.
    await enforceInstanceRateLimit(`constraints:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`constraints:${userId}`, 30, 60, "fail_open");
    return Response.json(await getProfile(client, userId));
  });
}

export async function PUT(req: Request): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`constraints:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`constraints:${userId}`, 30, 60);
    const { dietChoices, ...body } = await readJson(req, editorPutSchema, 8 * 1024);
    const result = await putProfile(client, userId, body, { choices: dietChoices ?? { on: [], off: [] } });
    if (result.status === "ok" && body.conditions !== undefined) {
      await recomputeAfterHoldChange(client, userId, "constraints");
    }
    return Response.json(result, { status: result.status === "conflict" ? 409 : 200 });
  });
}

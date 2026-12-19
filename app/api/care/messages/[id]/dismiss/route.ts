import { requireUser } from "@/lib/server/auth";
import { markCareMessage } from "@/lib/server/care-messages";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { assertUuidParam, noStoreJson, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return runNoStore(async () => {
    await enforceRateLimit(`care-messages-dismiss:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`care-messages-dismiss:${userId}`, 60, 60);
    const { id } = await ctx.params;
    assertUuidParam(id, "Invalid message ID.");
    return noStoreJson({ marked: await markCareMessage(client, userId, id, "dismiss") });
  });
}

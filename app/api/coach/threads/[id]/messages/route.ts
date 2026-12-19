/** DELETE empties a saved chat's transcript in place while keeping its title and billing history. */
import { requireUser } from "@/lib/server/auth";
import { clearChatThread } from "@/lib/server/coach-threads";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { assertCoachEnabled, noContent, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return runRoute(async () => {
    assertCoachEnabled();
    await enforceRateLimit(`coach:thread:messages:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`coach:thread:messages:${userId}`, 60, 60);
    await clearChatThread(client, userId, (await ctx.params).id);
    return noContent();
  });
}

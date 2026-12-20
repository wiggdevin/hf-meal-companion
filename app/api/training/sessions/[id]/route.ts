import { getSession } from "@/lib/server/training-sessions";
import { requireUser, enforceRateLimit, parseUuid, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) => noStoreRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:user:${userId}`, 120, 60);
  return { session: await getSession(client, userId, parseUuid((await ctx.params).id, "session id")) };
});

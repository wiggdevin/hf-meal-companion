import { applySessionOps } from "@/lib/server/training-sessions";
import { MAX_REQUEST_BYTES, trainingOpsSchema } from "@/lib/training/schema";
import { requireUser, readJson, enforceRateLimit, parseUuid, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) => route(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:user:${userId}`, 120, 60);
  const id = parseUuid((await ctx.params).id, "session id");
  const { ops } = await readJson(req, trainingOpsSchema, MAX_REQUEST_BYTES);
  return applySessionOps(client, userId, id, ops, new Date());
});

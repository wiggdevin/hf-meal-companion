import { exerciseParam, priorPerformance } from "@/lib/server/training-sessions";
import { requireUser, enforceRateLimit, parseUuid, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:user:${userId}`, 120, 60);
  const params = new URL(req.url).searchParams, exercise = exerciseParam(params);
  const except = params.get("except");
  return { prior: await priorPerformance(client, userId, exercise, except === null ? null : parseUuid(except, "session id")) };
});

import { sessionRecord, trainingHistory } from "@/lib/server/training-history";
import { exerciseParam } from "@/lib/server/training-sessions";
import { requireUser, enforceRateLimit, parseUuid, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** `exercise` asks for one exercise, `session` for the record that fell in it, and neither for every run. */
export const GET = (req: Request) => noStoreRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:user:${userId}`, 120, 60);
  const params = new URL(req.url).searchParams, session = params.get("session");
  const units = { weight: params.get("weight") === "kg" ? "kg" : "lb", distance: params.get("distance") === "km" ? "km" : "mi" } as const;
  if (session !== null) return { record: await sessionRecord(client, userId, parseUuid(session, "session id"), units) };
  return trainingHistory(client, userId, params.has("exercise") ? exerciseParam(params) : null, units);
});

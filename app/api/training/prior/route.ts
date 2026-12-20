import { priorPerformance } from "@/lib/server/training-sessions";
import { HttpError, requireUser, enforceRateLimit, parseUuid, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:user:${userId}`, 120, 60);
  const params = new URL(req.url).searchParams;
  const exercise = (params.get("exercise") ?? "").trim();
  if (exercise.length === 0 || exercise.length > 120 || /[\0\p{Cs}]/u.test(exercise)) {
    throw new HttpError(400, "bad_request", "exercise must be 1 to 120 valid characters.");
  }
  const except = params.get("except");
  return { prior: await priorPerformance(client, userId, exercise, except === null ? null : parseUuid(except, "session id")) };
});

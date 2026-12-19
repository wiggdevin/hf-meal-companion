import { parseTrainingDate, trainingDay } from "@/lib/server/training-day";
import { requireUser, enforceRateLimit, noStoreAll } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:day:${userId}`, 120, 60);
  return trainingDay(client, userId, parseTrainingDate(new URL(req.url).searchParams.get("date")));
});

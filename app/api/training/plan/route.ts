import { MAX_PLAN_REQUEST_BYTES, readTrainingPlan, saveTrainingPlan, trainingPlanSaveSchema } from "@/lib/server/training-plan";
import { requireUser, readJson, enforceRateLimit, noStoreAll } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:plan:read:${userId}`, 120, 60);
  return { plan: await readTrainingPlan(client, userId) };
});
export const POST = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:plan:write:${userId}`, 60, 60);
  const body = await readJson(req, trainingPlanSaveSchema, MAX_PLAN_REQUEST_BYTES);
  return { plan: await saveTrainingPlan(client, userId, body) };
});

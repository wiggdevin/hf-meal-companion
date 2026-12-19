import {
  listTrainingRoutines, MAX_ROUTINE_REQUEST_BYTES, saveTrainingRoutine, trainingRoutineSaveSchema,
} from "@/lib/server/training-routines";
import { requireUser, readJson, enforceRateLimit, noStoreAll } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:routines:read:${userId}`, 120, 60);
  return { routines: await listTrainingRoutines(client, userId) };
});
export const POST = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:routines:write:${userId}`, 60, 60);
  const body = await readJson(req, trainingRoutineSaveSchema, MAX_ROUTINE_REQUEST_BYTES);
  return { routine: await saveTrainingRoutine(client, userId, body) };
});

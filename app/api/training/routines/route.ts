import { adminClient } from "@/lib/server/admin";
import { deleteTrainingRoutine } from "@/lib/server/training-delete";
import { listTrainingRoutines, MAX_ROUTINE_REQUEST_BYTES, saveTrainingRoutine,
  trainingRoutineSaveSchema } from "@/lib/server/training-routines";
import { requireUser, readJson, enforceRateLimit, HttpError, noStoreAll, parseUuid } from "@/app/api/shopping/_route";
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
/** `?id=&rev=`: the revision that the person saw. */
export const DELETE = (req: Request) => noStoreAll(async () => {
  const { userId } = await requireUser(req);
  await enforceRateLimit(`training:routines:write:${userId}`, 60, 60);
  const asked = new URL(req.url).searchParams, id = parseUuid(asked.get("id") ?? "", "routine id").toLowerCase(), rev = Number(asked.get("rev"));
  if (!Number.isInteger(rev) || rev < 1 || rev > 2_147_483_647) throw new HttpError(400, "bad_request", "Invalid rev.");
  await deleteTrainingRoutine(adminClient(), userId, id, rev);
  return { deleted: true };
});

import { listWorkoutTracks, readWorkoutTrack, saveWorkoutTrack } from "@/lib/server/workout-tracks";
import { MAX_TRACK_BYTES, trackSchema } from "@/lib/training/track";
import { requireUser, readJson, enforceRateLimit, parseUuid, noStoreAll } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:tracks:read:${userId}`, 120, 60);
  const id = new URL(req.url).searchParams.get("workoutId");
  return id === null
    ? { tracks: await listWorkoutTracks(client, userId) }
    : { track: await readWorkoutTrack(client, userId, parseUuid(id, "workoutId")) };
});
export const POST = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:tracks:write:${userId}`, 30, 60);
  return { summary: await saveWorkoutTrack(client, userId, await readJson(req, trackSchema, MAX_TRACK_BYTES)) };
});

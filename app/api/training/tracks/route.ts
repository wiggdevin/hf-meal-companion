/** Owner-only private workout tracks (JADOS 05b). No samples in collection or write responses. */
import { requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { parseUuid } from "@/lib/server/validate";
import { listWorkoutTracks, readWorkoutTrack, saveWorkoutTrack } from "@/lib/server/workout-tracks";
import { MAX_TRACK_BYTES, trackSchema } from "@/lib/training/track";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:tracks:read:${userId}`, 120, 60);
    const id = new URL(req.url).searchParams.get("workoutId");
    res = Response.json(id === null
      ? { tracks: await listWorkoutTracks(client, userId) }
      : { track: await readWorkoutTrack(client, userId, parseUuid(id, "workoutId")) });
  } catch (error) {
    res = jsonError(error);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export async function POST(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:tracks:write:${userId}`, 30, 60);
    const track = await readJson(req, trackSchema, MAX_TRACK_BYTES);
    res = Response.json({ summary: await saveWorkoutTrack(client, userId, track) });
  } catch (error) {
    res = jsonError(error);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}

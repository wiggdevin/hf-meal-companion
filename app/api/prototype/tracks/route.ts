/** Owner-only tracks on the isolated Craft stack. No samples in collection or write responses. */
import { requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { requireDemo } from "@/lib/server/prototype-demo";
import { listPrototypeTracks, readPrototypeTrack, savePrototypeTrack } from "@/lib/server/prototype-tracks";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { parseUuid } from "@/lib/server/validate";
import { MAX_TRACK_BYTES, trackSchema } from "@/lib/training/track";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    requireDemo();
    await enforceRateLimit(`prototype:tracks:read:${userId}`, 120, 60);
    const id = new URL(req.url).searchParams.get("workoutId");
    res = Response.json(id === null
      ? { tracks: await listPrototypeTracks(client, userId) }
      : { track: await readPrototypeTrack(client, userId, parseUuid(id, "workoutId")) });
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
    requireDemo();
    await enforceRateLimit(`prototype:tracks:write:${userId}`, 30, 60);
    const track = await readJson(req, trackSchema, MAX_TRACK_BYTES);
    res = Response.json({ summary: await savePrototypeTrack(client, userId, track) });
  } catch (error) {
    res = jsonError(error);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}

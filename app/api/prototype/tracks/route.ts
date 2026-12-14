/** Owner-only tracks on the isolated Craft stack. No samples in collection or write responses. */
import { HttpError, requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { prototypeDayAllowed } from "@/lib/server/prototype-day";
import { listPrototypeTracks, readPrototypeTrack, savePrototypeTrack } from "@/lib/server/prototype-tracks";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { parseUuid } from "@/lib/server/validate";
import { MAX_TRACK_BYTES, trackSchema } from "@/lib/training/track";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function requireDemo() {
  if (!prototypeDayAllowed() || process.env.NEXT_PUBLIC_CRAFT_DEMO !== "1" ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== "http://127.0.0.1:57321" ||
      process.env.SUPABASE_URL !== "http://127.0.0.1:57321") {
    throw new HttpError(404, "not_found", "Not found.");
  }
}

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

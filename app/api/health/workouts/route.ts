/**
 * GET/POST /api/health/workouts — JWT, 16 KB, 60/min/user (Lane 4).
 *
 * GET `?from=YYYY-MM-DD&to=YYYY-MM-DD` (at most 92 days): the account's live workouts, HealthKit
 * and hand-logged, newest first. POST logs one session by hand (lib/health/workouts.ts
 * `workoutCreateSchema`). The caller's RLS client does every read and write.
 */
import { HttpError, requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { isCalendarDate } from "@/lib/server/validate";
import { checkRange, createWorkout, listWorkouts } from "@/lib/server/workouts";
import { workoutCreateSchema } from "@/lib/health/workouts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 16 * 1024;

export async function GET(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:workouts:user:${userId}`, 60, 60);
    const url = new URL(req.url);
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    if (!isCalendarDate(from) || !isCalendarDate(to)) {
      throw new HttpError(400, "bad_request", "from and to must be dates (YYYY-MM-DD).");
    }
    checkRange(from, to);
    const workouts = await listWorkouts(client, userId, from, to);
    return Response.json({ workouts }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:workouts:user:${userId}`, 60, 60);
    const body = await readJson(req, workoutCreateSchema, MAX_BYTES);
    const workout = await createWorkout(client, userId, body);
    return Response.json({ workout }, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}

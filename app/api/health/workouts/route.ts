/** GET/POST /api/health/workouts — lists workouts in a <=92-day window, with the training session behind each, or logs a manual workout. */
import { workoutCreateSchema } from "@/lib/health/workouts";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { checkRange, createWorkout, listWorkouts } from "@/lib/server/workouts";
import { dateRangeOf, noStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:workouts:user:${userId}`, 60, 60);
    const { from, to } = dateRangeOf(req);
    checkRange(from, to);
    return noStoreJson({ workouts: await listWorkouts(client, userId, from, to, { sessions: true }) });
  });
}

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:workouts:user:${userId}`, 60, 60);
    const workout = await createWorkout(client, userId, await readJson(req, workoutCreateSchema, 16 * 1024));
    return Response.json({ workout }, { status: 201 });
  });
}

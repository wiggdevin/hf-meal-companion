/** PATCH/DELETE /api/health/workouts/[id] — optimistic-rev update or soft delete for one workout. */
import { workoutPatchSchema } from "@/lib/health/workouts";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { parseUuid } from "@/lib/server/validate";
import { deleteWorkout, updateWorkout } from "@/lib/server/workouts";
import { noContent, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Context): Promise<Response> {
  return runRoute(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:workouts:user:${userId}`, 60, 60);
    const id = parseUuid((await ctx.params).id, "workout id");
    return Response.json({ workout: await updateWorkout(client, userId, id, await readJson(req, workoutPatchSchema, 8 * 1024)) });
  });
}

export async function DELETE(req: Request, ctx: Context): Promise<Response> {
  return runRoute(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:workouts:user:${userId}`, 60, 60);
    const id = parseUuid((await ctx.params).id, "workout id");
    const raw = new URL(req.url).searchParams.get("rev");
    const rev = raw === null ? null : Number(raw);
    if (rev !== null && !(Number.isInteger(rev) && rev >= 1)) throw new HttpError(400, "bad_request", "Invalid rev.");
    await deleteWorkout(client, userId, id, rev);
    return noContent();
  });
}

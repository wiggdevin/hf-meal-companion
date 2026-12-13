/**
 * PATCH/DELETE /api/health/workouts/[id] — JWT, 8 KB, 60/min/user (Lane 4).
 *
 * PATCH edits one live workout and names the `rev` it saw (409 `stale` when it is older). A
 * HealthKit workout takes only `rpe` and `notes` (422 `vendor_owned` otherwise). DELETE is a soft
 * delete (`deleted_at`); `?rev=` makes it conditional the same way.
 */
import { HttpError, requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { parseUuid } from "@/lib/server/validate";
import { deleteWorkout, updateWorkout } from "@/lib/server/workouts";
import { workoutPatchSchema } from "@/lib/health/workouts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024;
type Context = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Context): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:workouts:user:${userId}`, 60, 60);
    const id = parseUuid((await ctx.params).id, "workout id");
    const patch = await readJson(req, workoutPatchSchema, MAX_BYTES);
    const workout = await updateWorkout(client, userId, id, patch);
    return Response.json({ workout });
  } catch (e) {
    return jsonError(e);
  }
}

export async function DELETE(req: Request, ctx: Context): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:workouts:user:${userId}`, 60, 60);
    const id = parseUuid((await ctx.params).id, "workout id");
    const raw = new URL(req.url).searchParams.get("rev");
    const rev = raw === null ? null : Number(raw);
    if (rev !== null && !(Number.isInteger(rev) && rev >= 1)) throw new HttpError(400, "bad_request", "Invalid rev.");
    await deleteWorkout(client, userId, id, rev);
    return new Response(null, { status: 204 });
  } catch (e) {
    return jsonError(e);
  }
}

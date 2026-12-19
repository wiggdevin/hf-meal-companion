/** POST /api/coach/undo/[id] — performs or records local completion of one coach undo. */
import { z } from "zod";
import { performUndoSchema, type CoachUndoResult } from "@/lib/coach/undo-types";
import { HttpError, requireUser } from "@/lib/server/auth";
import { performUndo } from "@/lib/server/coach-undo";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCoachEnabled, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return runRoute(async () => {
    assertCoachEnabled();
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`coach:undo:perform:${userId}`, 30, 60);
    const { id } = await ctx.params;
    if (!z.uuid().safeParse(id).success) throw new HttpError(404, "not_found", "No such undo.");
    const body = await readJson(req, performUndoSchema, 1_024);
    const undo = await performUndo(client, userId, id, { local: body.local === true });
    return Response.json({ undo, performed: body.local ? "local" : "server" } satisfies CoachUndoResult);
  });
}

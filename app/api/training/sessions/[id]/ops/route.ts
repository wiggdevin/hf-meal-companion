/**
 * POST /api/training/sessions/[id]/ops — JWT, 1 MB, 120/min/user (JADOS 05a).
 *
 * Every change of a session: pause, resume, sets, rest timer, finish, discard and corrections
 * (lib/training/schema.ts `trainingOpsSchema`). Operations run in order and each carries an `opId`,
 * so a retry changes nothing. Answers `{ session, applied }`. `applied` is lower than the number
 * sent when one was refused part way: send the rest again and the refused one answers with its own
 * error (409 `stale`, `session_closed`, `already_finished`; 404; 422).
 */
import { requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { applySessionOps } from "@/lib/server/training-sessions";
import { parseUuid } from "@/lib/server/validate";
import { trainingOpsSchema } from "@/lib/training/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 1024 * 1024;
type Context = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Context): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:user:${userId}`, 120, 60);
    const id = parseUuid((await ctx.params).id, "session id");
    const { ops } = await readJson(req, trainingOpsSchema, MAX_BYTES);
    return Response.json(await applySessionOps(client, userId, id, ops, new Date()));
  } catch (e) {
    return jsonError(e);
  }
}

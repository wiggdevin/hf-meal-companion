/**
 * GET /api/training/sessions/[id] — JWT, 120/min/user (JADOS 05a). One session with its history.
 * 404 `session_not_found`. 409 `unreadable`, or `unreadable_ended` when it is no longer live.
 */
import { requireUser } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { getSession } from "@/lib/server/training-sessions";
import { parseUuid } from "@/lib/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Context): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:user:${userId}`, 120, 60);
    const id = parseUuid((await ctx.params).id, "session id");
    return Response.json({ session: await getSession(client, userId, id) },
      { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}

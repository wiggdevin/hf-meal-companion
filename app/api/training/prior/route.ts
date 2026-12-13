/**
 * GET /api/training/prior?exercise=<name>&except=<session id> — JWT, 120/min/user (JADOS 05a).
 *
 * `{ prior }`: the completed sets of this exercise in the last finished session that has one, or
 * null. These are the recorded figures only; a suggestion is never part of the answer.
 */
import { HttpError, requireUser } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { priorPerformance } from "@/lib/server/training-sessions";
import { parseUuid } from "@/lib/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:user:${userId}`, 120, 60);
    const params = new URL(req.url).searchParams;
    const exercise = (params.get("exercise") ?? "").trim();
    if (exercise.length === 0 || exercise.length > 120 || /[\0\p{Cs}]/u.test(exercise)) {
      throw new HttpError(400, "bad_request", "exercise must be 1 to 120 valid characters.");
    }
    const except = params.get("except");
    const prior = await priorPerformance(client, userId, exercise,
      except === null ? null : parseUuid(except, "session id"));
    return Response.json({ prior }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}

/**
 * GET /api/training/day?date=YYYY-MM-DD — JWT, 120/min/user.
 *
 * `{ accountId, date, day, training: { sessions, unreadable } }` (lib/server/training-day.ts).
 * The session check comes first, as on every cookie route (tests/tenancy/route-account-header.test.ts).
 * 400 for a missing or bad date, 409 `plan_unreadable`, 503 `unavailable` before the training migration.
 * Every answer is `no-store`.
 */
import { requireUser } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { parseTrainingDate, trainingDay } from "@/lib/server/training-day";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:day:${userId}`, 120, 60);
    const date = parseTrainingDate(new URL(req.url).searchParams.get("date"));
    res = Response.json(await trainingDay(client, userId, date));
  } catch (e) {
    res = jsonError(e);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}

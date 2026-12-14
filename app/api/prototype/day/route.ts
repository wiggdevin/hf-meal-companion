/**
 * GET /api/prototype/day?date=YYYY-MM-DD — JWT, 120/min/user, local development only.
 *
 * `{ accountId, date, day, training: { sessions, unreadable } }` (lib/server/prototype-day.ts).
 * Outside development a signed-in caller gets 404 before any read. The session check comes first, as
 * on every cookie route (tests/tenancy/route-account-header.test.ts). 400 for a missing or bad date,
 * 409 `plan_unreadable`, 503 `unavailable` before the training migration. Every answer is no-store.
 */
import { HttpError, requireUser } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { parsePrototypeDate, prototypeDay, prototypeDayAllowed } from "@/lib/server/prototype-day";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    if (!prototypeDayAllowed()) throw new HttpError(404, "not_found", "Not found.");
    await enforceRateLimit(`prototype:day:${userId}`, 120, 60);
    const date = parsePrototypeDate(new URL(req.url).searchParams.get("date"));
    res = Response.json(await prototypeDay(client, userId, date));
  } catch (e) {
    res = jsonError(e);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}

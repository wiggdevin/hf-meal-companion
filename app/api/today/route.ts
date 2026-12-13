/**
 * GET /api/today — JWT, 120/min/user.
 *
 * Returns `{ date, zone, status, target, totals, water, meals }` using the caller's RLS-scoped Supabase
 * client. `meals` is the food log only: MCP `get_today` also lists eaten planned meals (JA-001).
 */
import { todaySummary } from "@/lib/mcp/meals-tools";
import { HttpError, requireUser } from "@/lib/server/auth";
import { loggedEntries } from "@/lib/server/day-context";
import { jsonError } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { isCalendarDate } from "@/lib/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`today:read:${userId}`, 120, 60);
    const rawDate = new URL(req.url).searchParams.get("date");
    let requestedDate: string | undefined;
    if (rawDate !== null && rawDate !== "") {
      if (!isCalendarDate(rawDate)) {
        throw new HttpError(400, "bad_request", "date must be a calendar date (YYYY-MM-DD).");
      }
      requestedDate = rawDate;
    }
    const summary = await todaySummary({ userId, admin: client }, new Date(), requestedDate, { rls: true });
    const meals = await loggedEntries(client, userId, summary.date);
    return Response.json({ ...summary, meals }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}

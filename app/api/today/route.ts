import { todaySummary } from "@/lib/mcp/meals-tools";
import { loggedEntries } from "@/lib/server/day-context";
import { isCalendarDate } from "@/lib/server/validate";
import { HttpError, requireUser, enforceRateLimit, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`today:read:${userId}`, 120, 60);
  const rawDate = new URL(req.url).searchParams.get("date");
  const requestedDate = rawDate !== null && rawDate !== "" ? rawDate : undefined;
  if (requestedDate && !isCalendarDate(requestedDate)) {
    throw new HttpError(400, "bad_request", "date must be a calendar date (YYYY-MM-DD).");
  }
  const summary = await todaySummary({ userId, admin: client }, new Date(), requestedDate, { rls: true });
  return { ...summary, meals: await loggedEntries(client, userId, summary.date) };
});

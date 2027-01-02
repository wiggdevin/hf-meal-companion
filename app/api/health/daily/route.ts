/** GET /api/health/daily — merged daily health metrics and sources for a <=90-day window. */
import { healthIngestEnabled } from "@/lib/capabilities";
import { dailyQuerySchema, ianaTimeZoneSchema, MAX_DAILY_WINDOW_DAYS, type DailyHealthResponse } from "@/lib/health/contract";
import { HttpError, requireUser } from "@/lib/server/auth";
import { listSources, mergedDays } from "@/lib/server/health-daily";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { nightReach } from "@/lib/health/night";
import { withRecovery } from "@/lib/health/recovery-days";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { readSavedNights } from "@/lib/server/recovery-week";
import { listManualSleep } from "@/lib/server/workouts";
import { privateNoStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    if (!healthIngestEnabled()) throw new HttpError(503, "unavailable", "Health data is off.");
    const { searchParams } = new URL(req.url);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:daily:${userId}`, 60, 60);
    if (searchParams.get("ouraLinked") === "1") {
      const sources = await listSources(client, userId);
      return privateNoStoreJson({ linked: sources.some(s => s.kind === "oura" && !s.revoked) });
    }
    const parsed = dailyQuerySchema.safeParse({ from: searchParams.get("from"), to: searchParams.get("to") });
    if (!parsed.success) throw new HttpError(400, "bad_request", "from and to must be YYYY-MM-DD.");
    const { from, to } = parsed.data;
    const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
    if (span < 0) throw new HttpError(400, "bad_request", "to is before from.");
    if (span + 1 > MAX_DAILY_WINDOW_DAYS) throw new HttpError(400, "bad_request", `Window over ${MAX_DAILY_WINDOW_DAYS} days.`);
    const recovery = searchParams.get("recovery") === "1";
    const tz = recovery ? ianaTimeZoneSchema.safeParse(searchParams.get("tz")) : null;
    if (tz && !tz.success) throw new HttpError(400, "bad_request", "Choose a valid time zone.");
    const reach = recovery ? nightReach(addDays(from, -1), addDays(to, -1)) : { from, to };
    const includeImports = recovery && searchParams.get("imports") === "1";
    const [merged, typed, sources, saved] = await Promise.all([
      mergedDays(client, userId, reach.from, reach.to),
      recovery ? listManualSleep(client, userId, reach.from, reach.to) : [],
      listSources(client, userId),
      includeImports ? readSavedNights(client, userId) : [],
    ]);
    const days = tz?.success ? withRecovery(merged, tz.data, typed).filter((d) => d.local_date >= from && d.local_date <= to) : merged;
    return privateNoStoreJson({
      // Exact bed and wake times stay on the server: the phone reads nights from /api/health/sleep.
      // Imported readings are returned separately so they never enter the offline chart cache.
      ...(includeImports ? { savedReadings: saved.filter(n => n.date >= from && n.date <= to) } : {}),
      days: days.map((d) => ({ ...d, sleeps: undefined })), sources,
    } satisfies DailyHealthResponse);
  });
}

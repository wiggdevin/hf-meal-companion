/** GET/POST /api/health/sleep — reads merged + manual sleep nights or logs a manual night. */
import { isIanaTimeZone } from "@/lib/health/contract";
import { filedNights } from "@/lib/health/night";
import { sleepCreateSchema, type SleepNight } from "@/lib/health/workouts";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, addIsoDays, readAccountZone } from "@/lib/server/account-day";
import { requireUser } from "@/lib/server/auth";
import { mergedDays } from "@/lib/server/health-daily";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { checkRange, createManualSleep, listManualSleep } from "@/lib/server/workouts";
import { dateRangeOf, noStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:sleep:user:${userId}`, 60, 60);
    const { from, to } = dateRangeOf(req);
    checkRange(from, to);
    const asked = new URL(req.url).searchParams.get("tz");
    // A night begun after midnight belongs to the evening before, so the day past the range is read too.
    const [days, typed, zone] = await Promise.all([
      mergedDays(client, userId, from, addIsoDays(to, 1)), listManualSleep(client, userId, from, addIsoDays(to, 1)),
      isIanaTimeZone(asked) ? asked : readAccountZone(client, userId),
    ]);
    const filed = filedNights(days, typed, zone ?? ACCOUNT_DAY_LAST_RESORT_ZONE);
    const nights: SleepNight[] = days.filter((d) => d.local_date <= to).map((d) => {
      const night = filed.get(d.local_date); const body = night?.day ?? d; // The night's own HRV and heart rate come with it.
      return { date: d.local_date, minutes: night?.minutes ?? null, source: night?.day?.provenance.sleep_asleep?.kind ?? null,
        hrv: body.hrv_sdnn, rhr: body.resting_heart_rate, readiness: body.readiness_score, manual: night?.manual ?? null };
    });
    return noStoreJson({ nights: nights.reverse() });
  });
}

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:sleep:user:${userId}`, 60, 60);
    const sleep = await createManualSleep(client, userId, await readJson(req, sleepCreateSchema, 8 * 1024));
    return Response.json({ sleep }, { status: 201 });
  });
}

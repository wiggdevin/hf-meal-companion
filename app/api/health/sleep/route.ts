/** GET/POST /api/health/sleep — reads merged + manual sleep nights or logs a manual night. */
import { isIanaTimeZone } from "@/lib/health/contract";
import { nightReach, nightsIn, onlyANap } from "@/lib/health/night";
import { sleepCreateSchema, type SleepNight } from "@/lib/health/workouts";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, readAccountZone } from "@/lib/server/account-day";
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
    const reach = nightReach(from, to);
    const [days, typed, zone] = await Promise.all([
      mergedDays(client, userId, reach.from, reach.to), listManualSleep(client, userId, reach.from, reach.to),
      isIanaTimeZone(asked) ? asked : readAccountZone(client, userId),
    ]);
    const tz = zone ?? ACCOUNT_DAY_LAST_RESORT_ZONE;
    const nights: SleepNight[] = nightsIn(days, typed, tz, from, to).map(({ date, body, ...night }) => ({
      date, minutes: night.minutes, source: night.kind, hrv: body?.hrv_sdnn ?? null, rhr: body?.resting_heart_rate ?? null, readiness: body?.readiness_score ?? null,
      manual: night.manual, ...(onlyANap(night, date, tz) ? { nap: true } : {}) }));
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

/** GET/POST /api/health/sleep — reads merged + manual sleep nights or logs a manual night. */
import { sleepCreateSchema, type SleepNight } from "@/lib/health/workouts";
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
    const [days, manual] = await Promise.all([
      mergedDays(client, userId, from, to), listManualSleep(client, userId, from, to),
    ]);
    const manualByDate = new Map(manual.map((m) => [m.localDate, m]));
    const nights: SleepNight[] = days.map((d) => ({
      date: d.local_date, minutes: d.sleep_minutes, source: d.provenance.sleep_asleep?.kind ?? null,
      hrv: d.hrv_sdnn, rhr: d.resting_heart_rate, readiness: d.readiness_score,
      manual: manualByDate.get(d.local_date) ?? null,
    }));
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

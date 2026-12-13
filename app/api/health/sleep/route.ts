/**
 * GET/POST /api/health/sleep — JWT, 8 KB, 60/min/user (Lane 4).
 *
 * GET `?from=&to=` (at most 92 days): one row per night, filed under the local date it began —
 * the device night (Oura first, then the HealthKit stage union, then the largest export figure;
 * lib/health/daily.ts) with the day's HRV, resting heart rate and readiness, plus any night logged
 * by hand. POST logs a night by hand (idempotent on `requestId`). Sleep is recovery context: no
 * route or engine reads a short night as a reason to eat less.
 */
import { HttpError, requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { isCalendarDate } from "@/lib/server/validate";
import { mergedDays } from "@/lib/server/health-daily";
import { checkRange, createManualSleep, listManualSleep } from "@/lib/server/workouts";
import { sleepCreateSchema, type SleepNight } from "@/lib/health/workouts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024;

export async function GET(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:sleep:user:${userId}`, 60, 60);
    const url = new URL(req.url);
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    if (!isCalendarDate(from) || !isCalendarDate(to)) {
      throw new HttpError(400, "bad_request", "from and to must be dates (YYYY-MM-DD).");
    }
    checkRange(from, to);
    const [days, manual] = await Promise.all([mergedDays(client, userId, from, to),
      listManualSleep(client, userId, from, to)]);
    const manualByDate = new Map(manual.map((m) => [m.localDate, m]));
    const nights: SleepNight[] = days.map((d) => ({ date: d.local_date, minutes: d.sleep_minutes,
      source: d.provenance.sleep_asleep?.kind ?? null, hrv: d.hrv_sdnn, rhr: d.resting_heart_rate,
      readiness: d.readiness_score, manual: manualByDate.get(d.local_date) ?? null }));
    return Response.json({ nights: nights.reverse() }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:sleep:user:${userId}`, 60, 60);
    const body = await readJson(req, sleepCreateSchema, MAX_BYTES);
    const sleep = await createManualSleep(client, userId, body);
    return Response.json({ sleep }, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}

/** GET /api/health/daily — merged daily health metrics and sources for a <=90-day window. */
import { dailyQuerySchema, MAX_DAILY_WINDOW_DAYS, type DailyHealthResponse } from "@/lib/health/contract";
import { HttpError, requireUser } from "@/lib/server/auth";
import { listSources, mergedDays } from "@/lib/server/health-daily";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    if (!process.env.HEALTH_INGEST_ENABLED) throw new HttpError(503, "unavailable", "Health data is off.");
    const { searchParams } = new URL(req.url);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:daily:${userId}`, 60, 60);
    const parsed = dailyQuerySchema.safeParse({ from: searchParams.get("from"), to: searchParams.get("to") });
    if (!parsed.success) throw new HttpError(400, "bad_request", "from and to must be YYYY-MM-DD.");
    const { from, to } = parsed.data;
    const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
    if (span < 0) throw new HttpError(400, "bad_request", "to is before from.");
    if (span + 1 > MAX_DAILY_WINDOW_DAYS) throw new HttpError(400, "bad_request", `Window over ${MAX_DAILY_WINDOW_DAYS} days.`);
    return Response.json({
      // Exact bed and wake times stay on the server: the phone reads nights from /api/health/sleep.
      days: (await mergedDays(client, userId, from, to)).map((d) => ({ ...d, sleeps: undefined })),
      sources: await listSources(client, userId),
    } satisfies DailyHealthResponse);
  });
}

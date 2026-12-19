/** GET /api/expenditure — latest expenditure estimate and dated weight-trend series. */
import { requireUser } from "@/lib/server/auth";
import { latestEstimate, weightTrendSeries } from "@/lib/server/expenditure";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`expenditure:ip:${requestIp(req)}`, 60, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`expenditure:user:${userId}`, 60, 60);
    const [estimate, weightTrendSeriesKg] = await Promise.all([
      latestEstimate(client, userId), weightTrendSeries(client, userId),
    ]);
    return Response.json({ ...estimate, weightTrendSeriesKg });
  });
}

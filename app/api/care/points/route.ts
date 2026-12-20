import { requireUser } from "@/lib/server/auth";
import { readCarePoints, syncCarePoints } from "@/lib/server/care-points";
import { resolveCareDay } from "@/lib/server/care-zone";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await enforceRateLimit(`care-points:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`care-points:${userId}`, 60, 60);
    const day = await resolveCareDay(client, userId, "GET /api/care/points", new URL(req.url).searchParams.get("date"));
    await syncCarePoints(client, userId, day.date, day.zone);
    return noStoreJson(await readCarePoints(client, userId));
  });
}

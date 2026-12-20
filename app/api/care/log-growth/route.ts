import { careLogGrowthQuerySchema } from "@/lib/care/contract";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readCareLogGrowth } from "@/lib/server/care-log-growth";
import { resolveCareDay } from "@/lib/server/care-zone";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await enforceRateLimit(`care-log-growth:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`care-log-growth:${userId}`, 60, 60);
    const url = new URL(req.url);
    const parsed = careLogGrowthQuerySchema.safeParse({ opId: url.searchParams.get("opId") });
    if (!parsed.success) throw new HttpError(400, "bad_request", "A valid opId is required.");
    const day = await resolveCareDay(client, userId, "GET /api/care/log-growth", url.searchParams.get("date"));
    return noStoreJson(await readCareLogGrowth(client, userId, parsed.data.opId, day.zone));
  });
}

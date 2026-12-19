import { requireUser } from "@/lib/server/auth";
import { readCareAccolades, syncCareAccolades } from "@/lib/server/care-accolades";
import { resolveCareDay } from "@/lib/server/care-zone";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await enforceRateLimit(`care-accolades:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`care-accolades:${userId}`, 60, 60);
    const url = new URL(req.url);
    const day = await resolveCareDay(client, userId, "GET /api/care/accolades", url.searchParams.get("date"));
    await syncCareAccolades(client, userId, day.date, day.zone);
    return noStoreJson({ accolades: await readCareAccolades(client, userId, url.searchParams.get("unseen") === "1") });
  });
}

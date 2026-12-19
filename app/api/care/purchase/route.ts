import { carePurchaseRequestSchema } from "@/lib/care/contract";
import { requireUser } from "@/lib/server/auth";
import { purchaseCareItem } from "@/lib/server/care-shop";
import { resolveCareDay } from "@/lib/server/care-zone";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await enforceRateLimit(`care-purchase:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`care-purchase:${userId}`, 20, 60);
    const body = await readJson(req, carePurchaseRequestSchema, 2 * 1024);
    const day = await resolveCareDay(client, userId, "POST /api/care/purchase", new URL(req.url).searchParams.get("date"));
    return noStoreJson(await purchaseCareItem(client, userId, body.itemId, body.actionId, day.date, day.zone));
  });
}

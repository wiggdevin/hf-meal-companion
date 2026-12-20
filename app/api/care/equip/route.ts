import { careEquipRequestSchema } from "@/lib/care/contract";
import { requireUser } from "@/lib/server/auth";
import { equipCareItem } from "@/lib/server/care-shop";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await enforceRateLimit(`care-equip:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`care-equip:${userId}`, 30, 60);
    const body = await readJson(req, careEquipRequestSchema, 2 * 1024);
    return noStoreJson(await equipCareItem(client, userId, body.slot, body.itemId, body.rev ?? null));
  });
}

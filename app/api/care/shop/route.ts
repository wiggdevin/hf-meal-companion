import { requireUser } from "@/lib/server/auth";
import { readCareShop } from "@/lib/server/care-shop";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await enforceRateLimit(`care-shop:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`care-shop:${userId}`, 60, 60);
    return noStoreJson(await readCareShop(client, userId));
  });
}

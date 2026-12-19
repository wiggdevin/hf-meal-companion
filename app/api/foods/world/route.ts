/** GET/POST /api/foods/world — reads or switches the account's food world. */
import { adminClient } from "@/lib/server/admin";
import { requireUser } from "@/lib/server/auth";
import { foodWorldRequest, readFoodWorldState, setFoodWorld } from "@/lib/server/food-world";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    return noStoreJson(await readFoodWorldState(adminClient(), userId));
  });
}

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`food-world:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId } = await requireUser(req);
    await enforceRateLimit(`food-world:${userId}`, 10, 60);
    const result = await setFoodWorld(adminClient(), userId, await readJson(req, foodWorldRequest, 8 * 1024));
    return noStoreJson(result.body, result.status);
  });
}

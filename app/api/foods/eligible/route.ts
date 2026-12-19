/** GET /api/foods/eligible — v1 eligible set, v2 meal snapshot, or v3 open-world snapshot. */
import { requireUser } from "@/lib/server/auth";
import { eligibleFoods } from "@/lib/server/eligible-foods";
import { mealSnapshot } from "@/lib/server/meal-snapshot";
import { mealSnapshotV3 } from "@/lib/server/meal-snapshot-v3";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`eligible-foods:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`eligible-foods:${userId}`, 30, 60);
    const v = new URL(req.url).searchParams.get("v");
    const body = v === "3" ? await mealSnapshotV3(client, userId)
      : v === "2" ? await mealSnapshot(client, userId) : await eligibleFoods(client, userId);
    return noStoreJson(body);
  });
}

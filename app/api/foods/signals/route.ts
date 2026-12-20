/** POST /api/foods/signals — records taps on offered foods; always returns 202 so taps never block. */
import { FoodSignalBatch, SIGNAL_BODY_MAX_BYTES, partitionSignals } from "@/lib/foods/signals";
import { requireUser } from "@/lib/server/auth";
import { issuedFoodKey, ownedFoodKeyCheck, recordFoodSignals, SignalStoreError } from "@/lib/server/food-signals";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await enforceRateLimit(`foods-signals:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`foods-signals:${userId}`, 60, 60);
    const { events } = await readJson(req, FoodSignalBatch, SIGNAL_BODY_MAX_BYTES);
    const now = Date.now();
    const shaped = partitionSignals(events, now, issuedFoodKey);
    const owned = await ownedFoodKeyCheck(client, userId, shaped.eligible);
    const { eligible, rejected: notOwned } = partitionSignals(shaped.eligible, now, owned);
    if (eligible.length > 0) {
      try {
        await recordFoodSignals(userId, eligible);
      } catch (error) {
        console.warn("food signals: insert failed; answered 202", {
          code: error instanceof SignalStoreError ? error.code : "unexpected", events: eligible.length,
        });
      }
    }
    return noStoreJson({ accepted: eligible.length, rejected: shaped.rejected + notOwned }, 202);
  });
}

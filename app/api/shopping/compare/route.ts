/** POST /api/shopping/compare: how the stores nearby stand, from receipts. A store that receipts say too little about is not in the answer. Asks no store. */
import { z } from "zod";
import { linesToBuy } from "@/lib/server/list-lines";
import { usStateAt } from "@/lib/server/places";
import { assertReceiptScanEnabled } from "@/lib/server/receipts";
import { storePrices } from "@/lib/server/shared-prices";
import { enforceRateLimit, HttpError, noStoreRoute, readJson, requireRecipeUser } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.strictObject({ periodId: z.uuid().nullable(), stores: z.array(z.string().trim().min(1).max(120)).min(1).max(40),
  at: z.strictObject({ lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180) }).nullable() });

export const POST = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  assertReceiptScanEnabled();
  await enforceRateLimit(`shopping-compare:${userId}`, 20, 600);
  const { periodId, at, stores } = await readJson(req, Body, 8 * 1024);
  const [lines, state] = await Promise.all([periodId ? linesToBuy(client, userId, periodId) : null,
    // Without the state the prices of the whole country are left.
    at ? usStateAt(at.lat, at.lon).catch(() => null) : null]);
  if (state === "outside") throw new HttpError(404, "average_us_only", "Store prices are for the United States only.");
  return storePrices(client, userId, { stores: [...new Set(stores)], lines, state });
});

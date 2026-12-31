/** POST /api/shopping/average: what the open rows of a list cost about, from published US average prices. Asks no store. */
import { z } from "zod";
import { linesToBuy } from "@/lib/server/list-lines";
import { usStateAt } from "@/lib/server/places";
import { averageAnswer } from "@/lib/shopping/average/answer";
import { enforceRateLimit, HttpError, noStoreRoute, readJson, requireRecipeUser } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({ periodId: z.uuid(), at: z.object({ lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180) }).strict().nullable() }).strict();

export const POST = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-average:${userId}`, 20, 600);
  const { periodId, at } = await readJson(req, Body, 512);
  const [lines, state] = await Promise.all([linesToBuy(client, userId, periodId),
    // Without the state it is still a US average, and it says so.
    at ? usStateAt(at.lat, at.lon).catch(() => null) : null]);
  if (state === "outside") throw new HttpError(404, "average_us_only", "Average prices are for the United States only.");
  return averageAnswer(lines, state);
});

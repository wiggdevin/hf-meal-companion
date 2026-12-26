/** POST /api/shopping/average: what the open rows of a list cost about, from published US average prices. Asks no store. */
import { z } from "zod";
import { usStateAt } from "@/lib/server/places";
import { averageAnswer } from "@/lib/shopping/average/answer";
import { dateIn } from "@/lib/shopping/focus";
import { getPeriod } from "@/lib/shopping/repository";
import { isOfferedLine } from "@/lib/shopping/rule-marks";
import { netGrams } from "@/lib/shopping/shared";
import { shopRows, stillToBuy } from "@/lib/shopping/week/rows";
import { enforceRateLimit, HttpError, noStoreRoute, readJson, requireRecipeUser } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({ periodId: z.uuid(), at: z.object({ lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180) }).strict().nullable() }).strict();

export const POST = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-average:${userId}`, 20, 600);
  const { periodId, at } = await readJson(req, Body, 512);
  const [snapshot, state] = await Promise.all([getPeriod(client, userId, periodId),
    // Without the state it is still a US average, and it says so.
    at ? usStateAt(at.lat, at.lon).catch(() => null) : null]);
  if (state === "outside") throw new HttpError(404, "average_us_only", "Average prices are for the United States only.");
  if (!snapshot.readComplete) throw new HttpError(503, "shopping_incomplete_read", "Your full shopping list could not be read. Try again.");
  const { period } = snapshot, today = dateIn(new Date().toISOString(), period.timezone);
  const lines = shopRows(period, snapshot.lines, snapshot.purchaseWindows ?? [], today).filter(stillToBuy);
  return averageAnswer(lines.map((line) => ({ name: line.name, grams: netGrams(line), note: line.note, offered: isOfferedLine(line) })), state);
});

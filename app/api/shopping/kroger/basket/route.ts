/** POST /api/shopping/kroger/basket: the open lines of a list as products and prices at one Kroger store. Writes nothing. */
import { requireKroger } from "@/lib/server/kroger";
import { krogerBasket } from "@/lib/server/kroger-basket";
import { loadShoppingRuleContext } from "@/lib/server/shopping-rule-marks";
import { dateIn } from "@/lib/shopping/focus";
import { basketRequestSchema } from "@/lib/shopping/kroger/contract";
import { getPeriod } from "@/lib/shopping/repository";
import { shopRows, stillToBuy } from "@/lib/shopping/week/rows";
import { enforceRateLimit, HttpError, noStoreAll, readJson, requireRecipeUser } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const POST = (req: Request) => noStoreAll(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-kroger-basket:${userId}`, 10, 600);
  // Kroger counts the searches of the whole app, so no one person may use up the day for everyone.
  await enforceRateLimit(`shopping-kroger-basket-day:${userId}`, 20, 86_400);
  const { periodId, lat, lon } = await readJson(req, basketRequestSchema, 512), config = requireKroger();
  const snapshot = await getPeriod(client, userId, periodId);
  if (!snapshot.readComplete) throw new HttpError(503, "shopping_incomplete_read", "Your full shopping list could not be read. Try again.");
  // The same rows as on the list screen: a monthly list is bought, and ticked, week by week.
  const { period } = snapshot, today = dateIn(new Date().toISOString(), period.timezone);
  const lines = shopRows(period, snapshot.lines, snapshot.purchaseWindows ?? [], today).filter(stillToBuy);
  return krogerBasket(config, { lat, lon }, lines, await loadShoppingRuleContext(client, userId, lines));
});

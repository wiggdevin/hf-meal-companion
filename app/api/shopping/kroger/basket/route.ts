/** POST /api/shopping/kroger/basket: the open lines of a list as products and prices at one Kroger store. Writes nothing. */
import { requireKroger } from "@/lib/server/kroger";
import { krogerBasket } from "@/lib/server/kroger-basket";
import { onList, sharedWithOthers } from "@/lib/server/shared-list";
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
  const { snapshot, shared } = await onList({ client, userId }, periodId, async (at) => {
    const list = await getPeriod(at.client, at.ownerId, periodId);
    return { snapshot: list, shared: await sharedWithOthers(at, list.period) };
  });
  if (!snapshot.readComplete) throw new HttpError(503, "shopping_incomplete_read", "Your full shopping list could not be read. Try again.");
  // The same rows as on the list screen: a monthly list is bought, and ticked, week by week.
  const { period } = snapshot, today = dateIn(new Date().toISOString(), period.timezone);
  const lines = shopRows(period, snapshot.lines, snapshot.purchaseWindows ?? [], today).filter(stillToBuy);
  const basket = await krogerBasket(config, { lat, lon }, lines, await loadShoppingRuleContext(client, userId, lines));
  // The food rules of the others are not known here, and saying that there are some would tell on them. So nothing goes in the cart untouched.
  return shared ? { ...basket, items: basket.items.map((item) => ({ ...item, check: true })) } : basket;
});

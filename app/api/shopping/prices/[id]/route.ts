import { assertPriceBookEnabled, deleteQuote } from "@/lib/server/price-book";
import { id } from "@/lib/shopping/validation";
import { assertId, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const DELETE = (req: Request, context: { params: Promise<{ id: string }> }) => noStoreRoute(async () => {
  const { userId } = await requireRecipeUser(req);
  assertPriceBookEnabled();
  await enforceRateLimit(`shopping-prices:${userId}`, 60, 60);
  await deleteQuote(userId, assertId(id, (await context.params).id, "Invalid price ID."));
  return { deleted: true };
});

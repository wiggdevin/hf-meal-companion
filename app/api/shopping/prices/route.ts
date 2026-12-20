import { assertPriceBookEnabled, listQuotes, QuoteBody, recordQuote } from "@/lib/server/price-book";
import { readJson, enforceRateLimit, requireRecipeUser, NO_STORE, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  assertPriceBookEnabled();
  await enforceRateLimit(`shopping-prices:${userId}`, 60, 60);
  return { quotes: await listQuotes(client, userId) };
});
export const POST = (req: Request) => noStoreRoute(async () => {
  const { userId } = await requireRecipeUser(req);
  assertPriceBookEnabled();
  await enforceRateLimit(`shopping-prices:${userId}`, 60, 60);
  const saved = await recordQuote(userId, await readJson(req, QuoteBody, 4000));
  return Response.json({ quote: saved.quote, deleted: saved.deleted },
    { status: saved.created ? 201 : 200, headers: { "Cache-Control": NO_STORE } });
});

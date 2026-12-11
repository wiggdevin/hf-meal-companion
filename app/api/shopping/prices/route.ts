import { jsonError, readJson } from "@/lib/server/http";
import { listQuotes, QuoteBody, recordQuote, assertPriceBookEnabled } from "@/lib/server/price-book";
import { requireRecipeUser } from "@/lib/server/recipe-access";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    assertPriceBookEnabled();
    await enforceRateLimit(`shopping-prices:${userId}`, 60, 60);
    return Response.json({ quotes: await listQuotes(client, userId) }, { headers: NO_STORE });
  } catch (error) { return jsonError(error); }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const { userId } = await requireRecipeUser(req);
    assertPriceBookEnabled();
    await enforceRateLimit(`shopping-prices:${userId}`, 60, 60);
    const body = await readJson(req, QuoteBody, 4000);
    const saved = await recordQuote(userId, body);
    return Response.json({ quote: saved.quote, deleted: saved.deleted },
      { status: saved.created ? 201 : 200, headers: NO_STORE });
  } catch (error) { return jsonError(error); }
}

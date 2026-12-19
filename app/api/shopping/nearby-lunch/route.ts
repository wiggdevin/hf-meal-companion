import { loadShoppingRuleContext } from "@/lib/server/shopping-rule-marks";
import { roundCoarseCoord } from "@/lib/shopping/areas";
import { evaluateNearbyLunch, lunchCandidateToMarkable, nearbyLunchRequestSchema } from "@/lib/shopping/nearby-lunch";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-nearby-lunch:${userId}`, 30, 60);
    const parsed = await readJson(req, nearbyLunchRequestSchema, 16_384);
    const liveMenuFeedConnected = process.env.JADOS_LIVE_MENU_FEED_ENABLED === "1";
    // Strip client-asserted price/verification when no licensed feed is connected; coarsen coords to ~1 km.
    const candidates = parsed.candidates?.map((candidate) => (liveMenuFeedConnected
      ? candidate
      : { ...candidate, ingredientsVerified: false, priceUsd: null }));
    const request = {
      ...parsed,
      lat: parsed.lat != null ? roundCoarseCoord(parsed.lat) : null,
      lng: parsed.lng != null ? roundCoarseCoord(parsed.lng) : null,
      ...(candidates ? { candidates } : {}),
    };
    const ruleContext = await loadShoppingRuleContext(client, userId, (request.candidates ?? []).map(lunchCandidateToMarkable));
    return evaluateNearbyLunch({ request, ruleContext, liveMenuFeedConnected });
  });
}

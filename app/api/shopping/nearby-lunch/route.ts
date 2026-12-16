import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requireRecipeUser } from "@/lib/server/recipe-access";
import { loadShoppingRuleContext } from "@/lib/server/shopping-rule-marks";
import { roundCoarseCoord } from "@/lib/shopping/areas";
import {
  evaluateNearbyLunch,
  lunchCandidateToMarkable,
  nearbyLunchRequestSchema,
} from "@/lib/shopping/nearby-lunch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Live restaurant menu feed flag: stays false unless a licensed partner feed is explicitly
 * configured and verified (JADOS 04a / A4). Never invents restaurant prices.
 */
function isLiveMenuFeedConfigured(): boolean {
  return process.env.JADOS_LIVE_MENU_FEED_ENABLED === "1";
}

export async function POST(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-nearby-lunch:${userId}`, 30, 60);
    const parsed = await readJson(req, nearbyLunchRequestSchema, 16_384);

    const liveMenuFeedConnected = isLiveMenuFeedConfigured();

    // Coarsen coordinates to ~1 km before any downstream processing.
    // When no live menu feed is connected on the server, never trust client-asserted
    // `ingredientsVerified: true` or `priceUsd` so unverified inputs cannot spoof eligibility.
    const sanitizedCandidates = parsed.candidates?.map((candidate) =>
      liveMenuFeedConnected
        ? candidate
        : { ...candidate, ingredientsVerified: false, priceUsd: null },
    );
    const request = {
      ...parsed,
      lat: parsed.lat != null ? roundCoarseCoord(parsed.lat) : null,
      lng: parsed.lng != null ? roundCoarseCoord(parsed.lng) : null,
      ...(sanitizedCandidates ? { candidates: sanitizedCandidates } : {}),
    };

    const markables = (request.candidates ?? []).map(lunchCandidateToMarkable);
    const ruleContext = await loadShoppingRuleContext(client, userId, markables);

    const result = evaluateNearbyLunch({
      request,
      ruleContext,
      liveMenuFeedConnected,
    });

    return Response.json(result, { headers: NO_STORE });
  } catch (error) {
    return jsonError(error);
  }
}

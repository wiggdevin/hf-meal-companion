/** POST /api/foods/facets/warm — 202 immediate, warms caller's Eats-list facets in afterResponse. */
import { adminClient } from "@/lib/server/admin";
import { afterResponse } from "@/lib/server/after-response";
import { requireUser } from "@/lib/server/auth";
import { warmEatsFacets } from "@/lib/server/eats-facet-warm";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 15;

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`facets:warm:${userId}`, 6, 3600);
    afterResponse(async () => {
      try { await warmEatsFacets(adminClient(), userId, { maxFoods: 10 }); }
      catch (error) { console.error("eats facet warm failed", { userId, error }); }
    });
    return new Response(null, { status: 202 });
  });
}

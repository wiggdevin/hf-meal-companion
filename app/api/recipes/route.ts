import { z } from "zod";
import { recipeSearchFromWish } from "@/lib/coach/recipe-query";
import { accountTasteValues } from "@/lib/server/meal-snapshot-v3";
import { loadMarkedRecipeCandidates } from "@/lib/server/recipe-candidates";
import { withRecipeCosts } from "@/lib/server/recipe-cost";
import { HttpError, enforceRateLimit, requireRecipeUser, requestIp, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Query = z.object({
  q: z.string().max(120).default(""), cuisine: z.string().max(80).optional(),
  maxMinutes: z.coerce.number().int().min(1).max(1440).optional(),
  effort: z.enum(["none", "minimal", "standard"]).optional(),
  limit: z.coerce.number().int().min(1).max(64).default(3),
  minProtein: z.coerce.number().min(1).max(300).optional(),
});
const EFFORT = { none: 0, minimal: 1, standard: 2 } as const;
export async function GET(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    await enforceRateLimit(`recipe-search:pre:ip:${requestIp(req)}`, 120, 60);
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`recipe-search:${userId}`, 30, 60);
    const params = new URL(req.url).searchParams;
    const parsed = Query.safeParse(Object.fromEntries(params));
    if (!parsed.success) throw new HttpError(400, "bad_request", "Check recipe search filters.");
    const d = parsed.data;
    const inferred = recipeSearchFromWish(d.q, d.limit);
    if (inferred.unsupportedExclusion) {
      throw new HttpError(422, "unsupported_exclusion",
        "This search cannot check a one-off ingredient exclusion. Add it to Avoids, then search again.");
    }
    if (d.cuisine && inferred.search.cuisine && d.cuisine.toLowerCase() !== inferred.search.cuisine.toLowerCase()) {
      throw new HttpError(400, "conflicting_filters", "The cuisine in your search differs from the selected cuisine.");
    }
    const effort = d.effort && inferred.search.effort
      ? (EFFORT[d.effort] < EFFORT[inferred.search.effort] ? d.effort : inferred.search.effort)
      : d.effort ?? inferred.search.effort;
    const maxMinutes = d.maxMinutes && inferred.search.maxMinutes
      ? Math.min(d.maxMinutes, inferred.search.maxMinutes)
      : d.maxMinutes ?? inferred.search.maxMinutes;
    const result = await loadMarkedRecipeCandidates(client, userId, {
      query: inferred.search.query, cuisine: d.cuisine ?? inferred.search.cuisine, maxMinutes, effort,
      ...(inferred.search.occasion ? { occasion: inferred.search.occasion } : {}),
      ...(d.minProtein !== undefined ? { minProtein: d.minProtein } : {}),
      limit: d.limit,
    }, new Date(), () => accountTasteValues(client, userId));
    const recipes = await withRecipeCosts(client, userId, result.candidates, params.get("date"));
    return {
      recipes, count: result.candidates.length, limitations: result.noResultReasons,
      exactMatch: result.exactMatch, rulesFingerprint: result.rulesFingerprint,
      ...(result.preferenceFlags ? { ruleFlags: result.preferenceFlags } : {}),
    };
  });
}

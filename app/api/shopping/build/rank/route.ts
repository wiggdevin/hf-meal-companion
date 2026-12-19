import { withJevBudget } from "@/lib/ai/request-budget";
import { rankShoppingCandidates, shoppingRankRequestSchema } from "@/lib/server/shopping-build-rank";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(req: Request): Promise<Response> {
  return withJevBudget(() => noStoreRoute(async () => {
    const { userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-build-rank:${userId}`, 10, 60);
    return rankShoppingCandidates(await readJson(req, shoppingRankRequestSchema, 16 * 1024), userId);
  }));
}

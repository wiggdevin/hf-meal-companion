import { loadMarkedRecipeDetail } from "@/lib/server/recipe-candidates";
import { HttpError, requireRecipeUser, parseUuid, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request, context: { params: Promise<{ id: string }> }) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  const id = parseUuid((await context.params).id, "recipe ID");
  const result = await loadMarkedRecipeDetail(client, userId, id);
  if (!result) throw new HttpError(404, "not_found", "Recipe not found.");
  return { ...result.recipe, ...(result.preferenceFlags ? { ruleFlags: result.preferenceFlags } : {}) };
});

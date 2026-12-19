import { RecipeRulesUnchecked } from "@/lib/server/recipe-candidates";
import { noStore, previewRecipe } from "@/lib/server/recipe-plan";
import { recipePreviewBody } from "@/lib/shopping/preview-contract";
import { readJson, enforceRateLimit, requireRecipeUser, parseUuid, NO_STORE, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(req: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return route(async () => {
    const { client, userId } = await requireRecipeUser(req);
    const id = parseUuid((await context.params).id, "recipe ID");
    await enforceRateLimit(`recipe-preview:${userId}`, 30, 60);
    return previewRecipe(client, userId, id, await readJson(req, recipePreviewBody, 2000));
  }, {
    cache: NO_STORE,
    onError: (e) => (e instanceof RecipeRulesUnchecked
      ? Response.json({ error: e.code, message: e.message, ruleMark: e.ruleMark }, { status: e.status, headers: noStore })
      : null),
  });
}

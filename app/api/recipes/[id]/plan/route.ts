import { acceptedSelectionRuleMark } from "@/lib/server/recipe-candidates";
import { acceptPreview } from "@/lib/server/recipe-plan";
import { recipePlanBody } from "@/lib/shopping/preview-contract";
import { HttpError, readJson, enforceRateLimit, requireRecipeUser, parseUuid, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(req: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    const id = parseUuid((await context.params).id, "recipe ID");
    await enforceRateLimit(`recipe-plan:${userId}`, 20, 60);
    const body = await readJson(req, recipePlanBody, 2000);
    const preview = await client.from("recipe_plan_previews").select("kind,proof")
      .eq("id", body.previewId).eq("user_id", userId).maybeSingle();
    if (preview.error) throw new HttpError(503, "preview_unavailable", undefined, { cause: preview.error });
    if (preview.data?.kind !== "recipe" || preview.data.proof?.choices?.[0]?.recipeId !== id) {
      throw new HttpError(404, "not_found", "Recipe preview not found.");
    }
    const accepted = await acceptPreview(client, userId, body.previewId, body.requestId, body.acceptApproximate);
    const selection = accepted.selections[0];
    const { ruleMark, preferenceFlags } = await acceptedSelectionRuleMark(client, userId, selection);
    return { selection: { ...selection, ruleMark }, ...(preferenceFlags ? { ruleFlags: preferenceFlags } : {}) };
  });
}

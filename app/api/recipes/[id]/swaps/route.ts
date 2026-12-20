import { swapRequestBody } from "@/lib/recipes/swap-contract";
import { SwapRefusal, swapCandidates } from "@/lib/server/recipe-swaps";
import { readJson, enforceRateLimit, requireRecipeUser, parseUuid, NO_STORE, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(req: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return route(async () => {
    const { client, userId } = await requireRecipeUser(req);
    const id = parseUuid((await context.params).id, "recipe ID");
    await enforceRateLimit(`recipe-swaps:${userId}`, 60, 60);
    return swapCandidates(client, userId, id, await readJson(req, swapRequestBody, 8000));
  }, {
    cache: NO_STORE,
    onError: (e) => (e instanceof SwapRefusal
      ? Response.json(e.answer, { status: e.status, headers: { "Cache-Control": NO_STORE } })
      : null),
  });
}

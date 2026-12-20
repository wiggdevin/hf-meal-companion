import { previewShopping } from "@/lib/server/recipe-plan";
import { markShoppingItems } from "@/lib/server/shopping-rule-marks";
import { shoppingPreviewBody } from "@/lib/shopping/preview-contract";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-preview:${userId}`, 12, 60);
    const preview = await previewShopping(client, userId, await readJson(req, shoppingPreviewBody, 18000));
    return { ...preview, lines: await markShoppingItems(client, userId, preview.lines) };
  });
}

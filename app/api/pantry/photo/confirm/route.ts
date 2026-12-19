import { z } from "zod";
import { confirmPantryPhoto } from "@/lib/server/pantry-photo";
import { markShoppingItems } from "@/lib/server/shopping-rule-marks";
import { requestId as requestIdSchema } from "@/lib/shopping/validation";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 15;
const MAX_BYTES = 48 * 1024;
const Body = z.object({
  requestId: requestIdSchema,
  items: z.array(z.object({ name: z.string().min(1).max(160), grams: z.number().nonnegative().nullable() })).min(1).max(40),
});
export async function POST(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { userId, client } = await requireRecipeUser(req);
    await enforceRateLimit(`pantry:photo:confirm:user:${userId}`, 10, 60);
    const body = await readJson(req, Body, MAX_BYTES);
    const { written, failed } = await confirmPantryPhoto(client, userId, body.items, body.requestId);
    return { items: await markShoppingItems(client, userId, written), failed };
  });
}

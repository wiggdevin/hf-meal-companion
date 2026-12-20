import { z } from "zod";
import { markShoppingItems } from "@/lib/server/shopping-rule-marks";
import { listPantry, putPantry } from "@/lib/shopping/repository";
import { pantryDraft, requestId, revision } from "@/lib/shopping/validation";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({ requestId, item: pantryDraft, expectedRevision: revision.nullable() });
export async function GET(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-pantry:${userId}`, 60, 60);
    return { items: await markShoppingItems(client, userId, await listPantry(client, userId)) };
  });
}
export async function PUT(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-pantry:${userId}`, 60, 60);
    const body = await readJson(req, Body, 4000);
    const saved = await putPantry(client, userId, body.item, body.expectedRevision, body.requestId);
    return { item: (await markShoppingItems(client, userId, [saved]))[0] };
  });
}

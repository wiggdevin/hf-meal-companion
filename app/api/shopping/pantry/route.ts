import { z } from "zod";
import { markedKitchen } from "@/lib/server/at-home";
import { addTypedStock } from "@/lib/server/kitchen-add";
import { markShoppingItems } from "@/lib/server/shopping-rule-marks";
import { putPantry } from "@/lib/shopping/repository";
import { MAX_QUICK_ITEMS } from "@/lib/shopping/quick-add";
import { pantryDraft, requestId, revision } from "@/lib/shopping/validation";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({ requestId, item: pantryDraft, expectedRevision: revision.nullable() });
/** Foods as the person typed them: "2 lb chicken". */
const Typed = z.object({ requestId, typed: z.array(z.string().trim().min(1).max(160)).min(1).max(MAX_QUICK_ITEMS) });
export async function GET(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-pantry:${userId}`, 60, 60);
    return { items: await markedKitchen(client, userId) };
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
export async function POST(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-pantry-typed:${userId}`, 20, 60);
    const body = await readJson(req, Typed, 16_000);
    const { written, failed } = await addTypedStock(client, userId, body.typed, body.requestId);
    return { items: await markShoppingItems(client, userId, written), failed };
  });
}

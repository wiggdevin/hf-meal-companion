import { z } from "zod";
import { markShoppingItems } from "@/lib/server/shopping-rule-marks";
import { patchLine } from "@/lib/shopping/repository";
import { requireSavedStore } from "@/lib/shopping/saved-store-check";
import { id, linePatch, requestId, revision } from "@/lib/shopping/validation";
import { assertId, readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; lineId: string }> };
const Edit = z.object({ expectedRevision: revision, requestId, patch: linePatch });
const Remove = z.object({ expectedRevision: revision, requestId });
async function ids(context: Context) {
  const { id: periodId, lineId } = await context.params;
  return { periodId: assertId(id, periodId, "Invalid shopping line ID."), lineId: assertId(id, lineId, "Invalid shopping line ID.") };
}
export async function PATCH(req: Request, context: Context): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-lines:${userId}`, 60, 60);
    const { periodId, lineId } = await ids(context);
    const body = await readJson(req, Edit, 30_000);
    if (typeof body.patch.storePlaceId === "string") await requireSavedStore(client, userId, body.patch.storePlaceId);
    const saved = await patchLine(client, userId, periodId, lineId, body.expectedRevision, body.requestId, body.patch);
    return { line: (await markShoppingItems(client, userId, [saved]))[0] };
  });
}
export async function DELETE(req: Request, context: Context): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-lines:${userId}`, 60, 60);
    const { periodId, lineId } = await ids(context);
    const body = await readJson(req, Remove, 1024);
    await patchLine(client, userId, periodId, lineId, body.expectedRevision, body.requestId, {}, true);
    return { deleted: true };
  });
}

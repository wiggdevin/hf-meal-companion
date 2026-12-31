import { z } from "zod";
import { onList, shownList } from "@/lib/server/shared-list";
import { deletePeriod, getPeriod, patchPeriod } from "@/lib/shopping/repository";
import { id, periodPatch, requestId, revision } from "@/lib/shopping/validation";
import { assertId, HttpError, readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
const Body = z.object({ expectedRevision: revision, requestId, patch: periodPatch });
const DeleteBody = z.object({ expectedRevision: revision, requestId }).strict();
const periodId = async (context: Context) => assertId(id, (await context.params).id, "Invalid period ID.");
export async function GET(req: Request, context: Context): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-period-item:${userId}`, 60, 60);
    const asker = { client, userId }, listId = await periodId(context);
    return onList(asker, listId, async (at) => {
      const body = await getPeriod(at.client, at.ownerId, listId);
      if (!body.readComplete && new URL(req.url).searchParams.get("partial") !== "1") {
        throw new HttpError(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.");
      }
      return shownList(asker, at, body);
    });
  });
}
// A list is renamed and deleted by its owner alone, so these two do not look for a shared one.
export async function PATCH(req: Request, context: Context): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-period-item:${userId}`, 60, 60);
    const body = await readJson(req, Body, 6000);
    return { period: await patchPeriod(client, userId, await periodId(context), body.expectedRevision, body.requestId, body.patch) };
  });
}
export async function DELETE(req: Request, context: Context): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-period-item:${userId}`, 60, 60);
    const body = await readJson(req, DeleteBody, 1000);
    await deletePeriod(client, userId, await periodId(context), body.expectedRevision, body.requestId);
    return { deleted: true };
  });
}

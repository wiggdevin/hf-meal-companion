import { z } from "zod";
import { patchPurchaseWindow } from "@/lib/shopping/repository";
import { id, purchaseWindowPatch, requestId, revision } from "@/lib/shopping/validation";
import { assertId, readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Edit = z.object({ expectedRevision: revision, requestId, patch: purchaseWindowPatch });
export const PATCH = (req: Request, context: { params: Promise<{ id: string; windowId: string }> }) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-purchase-window:${userId}`, 60, 60);
  const { id: periodId, windowId } = await context.params;
  assertId(id, periodId, "Invalid purchase-window ID.");
  assertId(id, windowId, "Invalid purchase-window ID.");
  const body = await readJson(req, Edit, 2000);
  const purchaseWindow = await patchPurchaseWindow(
    client, userId, periodId, windowId, body.expectedRevision, body.requestId, body.patch,
  );
  return { purchaseWindow };
});

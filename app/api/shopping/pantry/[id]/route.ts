import { z } from "zod";
import { removeBought } from "@/lib/server/at-home";
import { removePantry } from "@/lib/shopping/repository";
import { id, requestId, revision } from "@/lib/shopping/validation";
import { assertId, readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Without a revision the id is the one of a ticked line: a food that only a list knows. */
const Body = z.object({ expectedRevision: revision.nullable(), requestId });
export const DELETE = (req: Request, context: { params: Promise<{ id: string }> }) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-pantry:${userId}`, 60, 60);
  const itemId = assertId(id, (await context.params).id, "Invalid pantry ID.");
  const body = await readJson(req, Body, 1024);
  if (body.expectedRevision === null) await removeBought(client, userId, itemId, body.requestId);
  else await removePantry(client, userId, itemId, body.expectedRevision, body.requestId);
  return { deleted: true };
});

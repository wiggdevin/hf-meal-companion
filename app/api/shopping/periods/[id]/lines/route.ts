import { z } from "zod";
import { guestDraft, onList, shownLines } from "@/lib/server/shared-list";
import { createLineOnce } from "@/lib/shopping/repository";
import { id, lineDraft, requestId } from "@/lib/shopping/validation";
import { assertId, readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({ requestId, line: lineDraft });
export async function POST(req: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-lines:${userId}`, 60, 60);
    const periodId = assertId(id, (await context.params).id, "Invalid period ID.");
    const body = await readJson(req, Body, 30_000);
    const asker = { client, userId };
    return onList(asker, periodId, async (at) => {
      const saved = await createLineOnce(at.client, at.ownerId, periodId, at.guest ? await guestDraft(asker, at, body.line) : body.line, body.requestId);
      return { line: (await shownLines(asker, at, [saved.line]))[0], created: saved.created };
    });
  }, 201);
}

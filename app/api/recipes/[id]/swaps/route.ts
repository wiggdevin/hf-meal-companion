import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requireRecipeUser } from "@/lib/server/recipe-access";
import { SwapRefusal, swapCandidates } from "@/lib/server/recipe-swaps";
import { swapRequestBody } from "@/lib/recipes/swap-contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Phase 20 2a R6 (D11): admitted swap candidates for one ingredient line. A 409 or 503 from the
 *  rule read keeps its status, with `{ candidates: [], token: null, reason }`. */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    const { id } = await context.params;
    if (!z.uuid().safeParse(id).success) throw new HttpError(400, "bad_request", "Invalid recipe ID.");
    await enforceRateLimit(`recipe-swaps:${userId}`, 60, 60);
    const body = await readJson(req, swapRequestBody, 8000);
    return Response.json(await swapCandidates(client, userId, id, body),
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof SwapRefusal) {
      return Response.json(error.answer, { status: error.status, headers: { "Cache-Control": "no-store" } });
    }
    return jsonError(error);
  }
}

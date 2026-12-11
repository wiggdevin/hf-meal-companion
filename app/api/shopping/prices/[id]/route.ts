import { HttpError } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { deleteQuote, assertPriceBookEnabled } from "@/lib/server/price-book";
import { requireRecipeUser } from "@/lib/server/recipe-access";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { id } from "@/lib/shopping/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(req: Request,
  context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { userId } = await requireRecipeUser(req);
    assertPriceBookEnabled();
    await enforceRateLimit(`shopping-prices:${userId}`, 60, 60);
    const quoteId = (await context.params).id;
    if (!id.safeParse(quoteId).success) throw new HttpError(400, "bad_request", "Invalid price ID.");
    await deleteQuote(userId, quoteId);
    return Response.json({ deleted: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return jsonError(error); }
}

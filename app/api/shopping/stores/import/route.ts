import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requireRecipeUser } from "@/lib/server/recipe-access";
import { ImportStores, importStores } from "@/lib/server/stores";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Moves the picks a phone kept in its browser onto the account; inserts only. */
export async function POST(req: Request): Promise<Response> {
  try {
    const { userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-stores:${userId}`, 60, 60);
    const body = await readJson(req, ImportStores, 4096);
    return Response.json({ stores: await importStores(userId, body) },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return jsonError(error); }
}

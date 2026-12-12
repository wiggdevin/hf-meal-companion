import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requireRecipeUser } from "@/lib/server/recipe-access";
import { DeleteStore, deleteStore, listStores, PatchStore, patchStore, PutStore, putStore } from "@/lib/server/stores";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-stores:${userId}`, 60, 60);
    return Response.json({ stores: await listStores(client, userId) }, { headers: NO_STORE });
  } catch (error) { return jsonError(error); }
}

export async function PUT(req: Request): Promise<Response> {
  try {
    const { userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-stores:${userId}`, 60, 60);
    const body = await readJson(req, PutStore, 2048);
    return Response.json({ store: await putStore(userId, body) }, { headers: NO_STORE });
  } catch (error) { return jsonError(error); }
}

export async function PATCH(req: Request): Promise<Response> {
  try {
    const { userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-stores:${userId}`, 60, 60);
    const body = await readJson(req, PatchStore, 2048);
    return Response.json({ store: await patchStore(userId, body) }, { headers: NO_STORE });
  } catch (error) { return jsonError(error); }
}

export async function DELETE(req: Request): Promise<Response> {
  try {
    const { userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-stores:${userId}`, 60, 60);
    const body = await readJson(req, DeleteStore, 2048);
    await deleteStore(userId, body.placeId);
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch (error) { return jsonError(error); }
}

import {
  DeleteOverride, deleteOverride, listOverrides, PutOverride, putOverride,
} from "@/lib/server/aisle-overrides";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requireRecipeUser } from "@/lib/server/recipe-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-aisles:${userId}`, 60, 60);
    return Response.json({ overrides: await listOverrides(client, userId) }, { headers: NO_STORE });
  } catch (error) { return jsonError(error); }
}

export async function PUT(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-aisles:${userId}`, 60, 60);
    const body = await readJson(req, PutOverride, 1024);
    return Response.json({ override: await putOverride(client, userId, body) }, { headers: NO_STORE });
  } catch (error) { return jsonError(error); }
}

export async function DELETE(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-aisles:${userId}`, 60, 60);
    const body = await readJson(req, DeleteOverride, 1024);
    await deleteOverride(client, userId, body.nameKey);
    return Response.json({ deleted: true }, { headers: NO_STORE });
  } catch (error) { return jsonError(error); }
}

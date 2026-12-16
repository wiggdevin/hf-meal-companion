import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requireRecipeUser } from "@/lib/server/recipe-access";
import {
  deleteSavedAreaById,
  eraseSavedAreasByKind,
  listSavedAreas,
  saveArea,
} from "@/lib/server/shopping-areas";
import { savedAreaCreateSchema, savedAreaDeleteSchema } from "@/lib/shopping/areas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-areas-read:${userId}`, 60, 60);
    const areas = await listSavedAreas(client, userId);
    return Response.json({ areas }, { headers: NO_STORE });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-areas-write:${userId}`, 30, 60);
    const draft = await readJson(req, savedAreaCreateSchema, 2048);
    const area = await saveArea(client, userId, draft);
    return Response.json({ area }, { status: 201, headers: NO_STORE });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-areas-delete:${userId}`, 30, 60);
    const body = await readJson(req, savedAreaDeleteSchema, 1024);
    if (body.id) {
      await deleteSavedAreaById(client, userId, body.id);
    } else if (body.kind) {
      await eraseSavedAreasByKind(client, userId, body.kind);
    }
    return Response.json({ deleted: true }, { headers: NO_STORE });
  } catch (error) {
    return jsonError(error);
  }
}

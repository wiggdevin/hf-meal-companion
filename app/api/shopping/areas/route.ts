import { deleteSavedAreaById, eraseSavedAreasByKind, listSavedAreas, saveArea } from "@/lib/server/shopping-areas";
import { savedAreaCreateSchema, savedAreaDeleteSchema } from "@/lib/shopping/areas";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-areas-read:${userId}`, 60, 60);
  return { areas: await listSavedAreas(client, userId) };
});
export const POST = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-areas-write:${userId}`, 30, 60);
  return { area: await saveArea(client, userId, await readJson(req, savedAreaCreateSchema, 2048)) };
}, 201);
export const DELETE = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-areas-delete:${userId}`, 30, 60);
  const body = await readJson(req, savedAreaDeleteSchema, 1024);
  if (body.id) await deleteSavedAreaById(client, userId, body.id);
  else if (body.kind) await eraseSavedAreasByKind(client, userId, body.kind);
  return { deleted: true };
});

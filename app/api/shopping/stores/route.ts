import { DeleteStore, deleteStore, listStores, PatchStore, patchStore, PutStore, putStore } from "@/lib/server/stores";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-stores:${userId}`, 60, 60);
  return { stores: await listStores(client, userId) };
});
export const PUT = (req: Request) => noStoreRoute(async () => {
  const { userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-stores:${userId}`, 60, 60);
  return { store: await putStore(userId, await readJson(req, PutStore, 2048)) };
});
export const PATCH = (req: Request) => noStoreRoute(async () => {
  const { userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-stores:${userId}`, 60, 60);
  return { store: await patchStore(userId, await readJson(req, PatchStore, 2048)) };
});
export const DELETE = (req: Request) => noStoreRoute(async () => {
  const { userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-stores:${userId}`, 60, 60);
  await deleteStore(userId, (await readJson(req, DeleteStore, 2048)).placeId);
  return { ok: true };
});

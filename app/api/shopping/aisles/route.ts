import { DeleteOverride, deleteOverride, listOverrides, PutOverride, putOverride } from "@/lib/server/aisle-overrides";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-aisles:${userId}`, 60, 60);
  return { overrides: await listOverrides(client, userId) };
});
export const PUT = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-aisles:${userId}`, 60, 60);
  return { override: await putOverride(client, userId, await readJson(req, PutOverride, 1024)) };
});
export const DELETE = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-aisles:${userId}`, 60, 60);
  await deleteOverride(client, userId, (await readJson(req, DeleteOverride, 1024)).nameKey);
  return { deleted: true };
});

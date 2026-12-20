import { ImportStores, importStores } from "@/lib/server/stores";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = (req: Request) => noStoreRoute(async () => {
  const { userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-stores:${userId}`, 60, 60);
  return { stores: await importStores(userId, await readJson(req, ImportStores, 4096)) };
});

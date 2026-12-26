import { findProducts } from "@/lib/server/product-search";
import { productQuerySchema } from "@/lib/shopping/products";
import { enforceRateLimit, noStoreRoute, readJson, requireUser } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireUser(req);
  await enforceRateLimit(`products:${userId}`, 20, 600);
  return findProducts(client, userId, await readJson(req, productQuerySchema, 1024));
});

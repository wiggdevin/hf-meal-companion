import { z } from "zod";
import { nearbyStores } from "@/lib/server/places";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({ lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180) }).strict();
export const POST = (req: Request) => noStoreRoute(async () => {
  const { userId } = await requireRecipeUser(req);
  await enforceRateLimit(`places-stores:${userId}`, 20, 600);
  const body = await readJson(req, Body, 256);
  return { stores: await nearbyStores(body.lat, body.lon) };
});

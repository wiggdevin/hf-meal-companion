import { z } from "zod";
import { geocodePlace } from "@/lib/server/places";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({ q: z.string().trim().min(1).max(120), country: z.string().regex(/^[A-Za-z]{2}$/) }).strict();
export const POST = (req: Request) => noStoreRoute(async () => {
  const { userId } = await requireRecipeUser(req);
  await enforceRateLimit(`places-geocode:${userId}`, 10, 600);
  const body = await readJson(req, Body, 1024);
  return geocodePlace(body.q, body.country);
});

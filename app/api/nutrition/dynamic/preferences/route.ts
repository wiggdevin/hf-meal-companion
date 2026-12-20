import { z } from "zod";
import { LIQUID_MODES } from "@/lib/nutrition/liquid-dynamic-types";
import { readPreferences, writePreferences } from "@/lib/server/dynamic-nutrition";
import { requireUser, readJson, enforceRateLimit, noStoreRoute, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ enabled: z.boolean(), mode: z.enum(LIQUID_MODES), weeklyRebalance: z.boolean() });
export const GET = (req: Request) => noStoreRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`nutrition:dynamic-prefs:user:${userId}`, 30, 60);
  return readPreferences(client, userId);
});
export const PUT = (req: Request) => route(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`nutrition:dynamic-prefs:user:${userId}`, 30, 60);
  return writePreferences(client, userId, await readJson(req, schema, 4096));
});

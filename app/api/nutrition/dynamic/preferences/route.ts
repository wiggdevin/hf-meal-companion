/**
 * GET/PUT /api/nutrition/dynamic/preferences — JWT, 4 KB, 30/min/user (Lane 4).
 *
 * The account's Liquid Dynamic Nutrition opt-in: `{ enabled, mode, weeklyRebalance }`. Off by
 * default. Never a target authority: turning it on changes no target revision.
 */
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { readPreferences, writePreferences } from "@/lib/server/dynamic-nutrition";
import { LIQUID_MODES } from "@/lib/nutrition/liquid-dynamic-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 4 * 1024;
const schema = z.object({ enabled: z.boolean(), mode: z.enum(LIQUID_MODES), weeklyRebalance: z.boolean() });

export async function GET(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`nutrition:dynamic-prefs:user:${userId}`, 30, 60);
    return Response.json(await readPreferences(client, userId), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}

export async function PUT(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`nutrition:dynamic-prefs:user:${userId}`, 30, 60);
    const prefs = await readJson(req, schema, MAX_BYTES);
    return Response.json(await writePreferences(client, userId, prefs));
  } catch (e) {
    return jsonError(e);
  }
}

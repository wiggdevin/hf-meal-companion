import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { afterResponse } from "@/lib/server/after-response";
import { applyLogEntry } from "@/lib/server/log";
import { requireUser, readJson, enforceRateLimit, requestIp, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 15;
const MAX_BYTES = 64 * 1024;
const envelope = z.record(z.string(), z.unknown());
const STATUS: Record<string, number> = { ok: 200, conflict: 409, deleted: 409, stale_revision: 409, gone: 410, invalid: 422 };
/** POST /api/log/commit — rate limit, identity, body (§8); idempotent on entry_id. */
export async function POST(req: Request): Promise<Response> {
  return route(async () => {
    await enforceRateLimit(`log:commit:ip:${requestIp(req)}`, 60, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`log:commit:user:${userId}`, 60, 60);
    const body = await readJson(req, envelope, MAX_BYTES);
    const result = await applyLogEntry(client, userId, body, {
      admin: adminClient(),
      labelFood: (body as { label_food?: unknown }).label_food,
      thumbnailPath: (body as { thumbnail_path?: unknown }).thumbnail_path,
    });
    if (result.status === "ok" && result.user_food_id) {
      afterResponse(async () => {
        try {
          const { ensureUserFoodFacets } = await import("@/lib/foods/facet-warm");
          await ensureUserFoodFacets([result.user_food_id as string], { userId });
        } catch (error) {
          console.error("user-food facet warm failed", { error });
        }
      });
    }
    return Response.json(result, { status: STATUS[result.status] ?? 500 });
  });
}

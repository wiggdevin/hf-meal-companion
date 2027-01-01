/** The caller can only refresh their own active link. No source or account IDs accepted. */
import { healthIngestEnabled } from "@/lib/capabilities";
import { privateNoStoreJson, runRoute } from "@/app/api/_api-route-a";
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import { syncOuraMonth } from "@/lib/server/oura";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    if (!healthIngestEnabled()) throw new HttpError(503, "unavailable", "Health sync is off.");
    await enforceRateLimit(`health:oura:sync:${userId}`, 6, 3600);
    const preview = new URL(req.url).searchParams.get("preview") === "1";
    try {
      const result = await syncOuraMonth(adminClient(), userId, preview);
      return privateNoStoreJson(result);
    } catch (e) {
      if (e instanceof HttpError && e.code === "not_connected") throw e;
      throw new HttpError(502, "sync_failed", "Oura could not sync. Try again later or reconnect your ring.");
    }
  });
}

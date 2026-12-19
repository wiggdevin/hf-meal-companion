/** GET /api/coach/threads/unread — count of live threads with an unopened weekly review. */
import { HttpError, requireUser } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { assertCoachEnabled, noStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    assertCoachEnabled();
    await enforceRateLimit(`coach:threads:unread:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`coach:threads:unread:${userId}`, 60, 60);
    const { count, error } = await client.from("coach_threads")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId).is("deleted_at", null).not("unread_at", "is", null);
    if (error || typeof count !== "number") {
      throw new HttpError(500, "internal", "Could not read your unread threads.");
    }
    return noStoreJson({ unread: count });
  });
}

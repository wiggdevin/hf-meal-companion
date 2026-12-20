/** POST /api/health/oura/disconnect — revokes Oura source and clears tokens; samples remain. */
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`health:oura:disconnect:${userId}`, 20, 3600);
    const { data, error } = await adminClient().from("health_sources")
      .update({ revoked_at: new Date().toISOString(), oauth: null })
      .eq("user_id", userId).eq("kind", "oura").select("id").maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, "not_found", "No Oura source.");
    return Response.json({ ok: true });
  });
}

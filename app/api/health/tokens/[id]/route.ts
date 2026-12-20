/** DELETE /api/health/tokens/[id] — revokes a source token while keeping its row for sample FKs. */
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { parseUuid } from "@/lib/server/validate";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`health:tokens:${userId}`, 20, 3600);
    const id = parseUuid((await ctx.params).id, "source id");
    const { data, error } = await adminClient().from("health_sources")
      .update({ revoked_at: new Date().toISOString() }).eq("id", id).eq("user_id", userId).select("id").maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, "not_found", "No such source.");
    return Response.json({ ok: true, id });
  });
}

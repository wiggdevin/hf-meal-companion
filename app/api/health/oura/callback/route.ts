/** GET /api/health/oura/callback — OAuth redirect verified by single-use oauth_states row. */
import { randomUUID } from "node:crypto";
import { ouraReturnUrl } from "@/lib/server/oura-return";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { completeOura, pullTwoDays } from "@/lib/server/oura";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function back(origin: string, state: string | null, reason?: string): Response {
  const url = ouraReturnUrl(state, origin);
  url.searchParams.set("oura", reason ? "error" : "connected");
  if (reason) url.searchParams.set("reason", reason);
  else url.searchParams.delete("reason");
  return Response.redirect(url, 302);
}

export async function GET(req: Request): Promise<Response> {
  const { origin, searchParams } = new URL(req.url);
  const state = searchParams.get("state");
  try {
    if (!process.env.HEALTH_INGEST_ENABLED) return back(origin, state, "disabled");
    const ip = req.headers.get("x-real-ip");
    await enforceRateLimit(ip ? `health:oura:callback:${ip}` : `health:oura:callback:anon:${randomUUID()}`, 20, 3600);
    if (searchParams.get("error")) return back(origin, state, "denied");
    const code = searchParams.get("code");
    if (!state || !code) return back(origin, state, "bad_state");
    const admin = adminClient();
    const { sourceId, userId } = await completeOura(admin, { state, code });
    const { data } = await admin.from("health_sources")
      .select("id, user_id, oauth").eq("id", sourceId).eq("user_id", userId).maybeSingle();
    if (data) {
      await pullTwoDays(
        admin, data as { id: string; user_id: string; oauth: string | null }, new Date().toISOString().slice(0, 10),
      ).catch(() => undefined);
    }
    return back(origin, state);
  } catch (e) {
    return back(origin, state, e instanceof HttpError ? e.code : "internal");
  }
}

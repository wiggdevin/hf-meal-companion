/** GET /api/health/oura/callback — OAuth redirect: the signed-in session and its single-use oauth_states row. */
import { healthIngestEnabled } from "@/lib/capabilities";
import { randomUUID } from "node:crypto";
import { ouraReturnUrl } from "@/lib/server/oura-return";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { completeOura, pullTwoDays } from "@/lib/server/oura";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { applyCookies, createRequestClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function back(req: Request, state: string | null, reason?: string): Response {
  const { origin } = new URL(req.url), url = ouraReturnUrl(state, origin);
  url.searchParams.set("oura", reason ? "error" : "connected");
  if (reason) url.searchParams.set("reason", reason);
  else url.searchParams.delete("reason");
  return applyCookies(req, new Response(null, { status: 302, headers: { location: url.toString() } }));
}

export async function GET(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url);
  const state = searchParams.get("state");
  try {
    if (!healthIngestEnabled()) return back(req, state, "disabled");
    const ip = req.headers.get("x-real-ip");
    await enforceRateLimit(ip ? `health:oura:callback:${ip}` : `health:oura:callback:anon:${randomUUID()}`, 20, 3600);
    if (searchParams.get("error")) return back(req, state, "denied");
    const code = searchParams.get("code");
    if (!state || !code) return back(req, state, "bad_state");
    const { data: session, error } = await createRequestClient(req).auth.getClaims(), userId = session?.claims?.sub;
    if (error || typeof userId !== "string" || !userId) return back(req, state, "signed_out");
    const admin = adminClient();
    const { sourceId } = await completeOura(admin, { state, code, userId, redirectScope: searchParams.get("scope") ?? undefined });
    const { data } = await admin.from("health_sources")
      .select("id, user_id, oauth").eq("id", sourceId).eq("user_id", userId).maybeSingle();
    if (data) {
      await pullTwoDays(
        admin, data as { id: string; user_id: string; oauth: string | null }, new Date().toISOString().slice(0, 10),
      ).catch(() => undefined);
    }
    return back(req, state);
  } catch (e) {
    return back(req, state, e instanceof HttpError ? e.code : "internal");
  }
}

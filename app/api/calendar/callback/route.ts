/** GET /api/calendar/callback: Google sends the person back here. It counts only for the account that is signed in in this browser and started it. */
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { calendarConfigured, completeCalendar } from "@/lib/server/google-calendar";
import { ouraReturnUrl } from "@/lib/server/oura-return";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { applyCookies, createRequestClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const { origin, searchParams } = new URL(req.url), state = searchParams.get("state"), code = searchParams.get("code");
  const back = (reason?: string): Response => {
    const url = ouraReturnUrl(state, origin);
    url.searchParams.set("calendar", reason ?? "connected");
    return applyCookies(req, new Response(null, { status: 302, headers: { location: url.toString(), "cache-control": "no-store" } }));
  };
  try {
    if (!calendarConfigured()) return back("calendar_off");
    await enforceRateLimit(`calendar:callback:${requestIp(req)}`, 20, 3600);
    if (searchParams.get("error")) return back("denied");
    if (!state || !code) return back("bad_state");
    const { data, error } = await createRequestClient(req).auth.getClaims(), userId = data?.claims?.sub;
    if (error || typeof userId !== "string" || !userId) return back("signed_out");
    await completeCalendar(adminClient(), { state, code, userId });
    return back();
  } catch (e) { return back(e instanceof HttpError ? e.code : "internal"); }
}

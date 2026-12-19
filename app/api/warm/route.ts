import { enforceRateLimit, requestIp, NO_STORE, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 5;
/** GET /api/warm — unauthenticated foreground ping to keep the region warm. */
export async function GET(req: Request): Promise<Response> {
  return route(async () => {
    await enforceRateLimit(`warm:ip:${requestIp(req)}`, 120, 60, "fail_open");
    return Response.json({ ok: true }, { headers: { "cache-control": NO_STORE } });
  });
}

import { timingSafeEqual } from "node:crypto";
import { opsMetricsSnapshot, parseDays } from "@/lib/server/ops-metrics";
import { HttpError, enforceRateLimit, requestIp, NO_STORE, noStoreAll } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MIN_TOKEN_CHARS = 32;
function bearerOk(req: Request, expected: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}
/** GET /api/ops/metrics — bearer-gated aggregate snapshot; 404 when OPS_METRICS_TOKEN is unset/short. */
export async function GET(req: Request): Promise<Response> {
  const expected = process.env.OPS_METRICS_TOKEN ?? "";
  if (expected.length < MIN_TOKEN_CHARS) {
    return Response.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": NO_STORE } });
  }
  return noStoreAll(async () => {
    const ip = requestIp(req);
    if (!bearerOk(req, expected)) {
      await enforceRateLimit(`ops-metrics-bad:ip:${ip}`, 10, 60);
      throw new HttpError(401, "unauthorized", "Unauthorized");
    }
    await enforceRateLimit(`ops-metrics:ip:${ip}`, 60, 60);
    const days = parseDays(new URL(req.url).searchParams.get("days"));
    try {
      return await opsMetricsSnapshot(days);
    } catch (cause) {
      throw new HttpError(503, "ops_metrics_unavailable", "Metrics are unavailable.", { cause });
    }
  });
}

/** POST /api/client-errors — unauthenticated allowlisted crash reports (4 KB cap, 30/min/IP). */
import { CLIENT_ERROR_LOG_PREFIX, CLIENT_ERROR_MAX_BYTES, cleanReport } from "@/lib/client-errors";
import { HttpError } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { readLimited, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];

const accepted = () => new Response(null, { status: 202, headers: { "cache-control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    const declared = req.headers.get("content-length");
    if (declared !== null && !(Number(declared) <= CLIENT_ERROR_MAX_BYTES)) {
      throw new HttpError(413, "too_large", `Body over ${CLIENT_ERROR_MAX_BYTES} bytes.`);
    }
    await enforceRateLimit(`client-errors:ip:${requestIp(req)}`, 30, 60);
    const raw = await readLimited(req, CLIENT_ERROR_MAX_BYTES);
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { return accepted(); }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return accepted();
    console.error(CLIENT_ERROR_LOG_PREFIX, JSON.stringify({
      ...cleanReport(parsed), serverBuild: process.env.VERCEL_GIT_COMMIT_SHA || null,
    }));
    return accepted();
  });
}

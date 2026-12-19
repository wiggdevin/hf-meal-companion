/** POST /api/health/ingest — bearer source-token health ingest with token-hash and edge-IP limits. */
import { z } from "zod";
import { MAX_INGEST_BYTES } from "@/lib/health/contract";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { applyIngest } from "@/lib/server/health-ingest";
import { resolveSourceByToken } from "@/lib/server/health-tokens";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { hashToken } from "@/lib/server/tokens";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    const flag = process.env.HEALTH_INGEST_ENABLED;
    if (!flag || flag === "0" || flag === "false") {
      throw new HttpError(503, "unavailable", "Health ingest is off.");
    }
    const header = req.headers.get("authorization") ?? "";
    const raw = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    await enforceRateLimit(`health:ingest:${raw ? hashToken(raw).toString("hex") : "none"}`, 30, 3600);
    await enforceRateLimit(`health:ingest:ip:${req.headers.get("x-real-ip") ?? "unknown"}`, 30, 3600);
    const source = await resolveSourceByToken(adminClient(), raw);
    if (!source) throw new HttpError(401, "unauthorized", "Unknown, revoked or expired token.");
    return Response.json(await applyIngest(adminClient(), source, await readJson(req, z.unknown(), MAX_INGEST_BYTES)));
  }, { wwwAuthenticate: "Bearer" });
}

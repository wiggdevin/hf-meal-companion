/**
 * GET|POST /api/cron/food-recalls: Vercel cron, daily (Phase 20 2a, S9 / spec D7).
 *
 * Reads new and corrected openFDA food enforcement reports into `food_recalls`
 * (lib/server/food-recalls.ts). The only 2a route outside the Shopping pilot gate: it names no
 * account and answers to `CRON_SECRET`, which is checked before the shared rate limit (as every
 * job, scale S2). A failed fetch is logged and writes nothing. Vercel's scheduler issues GET, so
 * both verbs share one handler.
 */
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { refreshFoodRecalls } from "@/lib/server/food-recalls";
import { jsonError } from "@/lib/server/http";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function run(req: Request): Promise<Response> {
  try {
    if (!cronSecretOk(req)) throw new HttpError(401, "unauthorized", "bad cron secret");
    await enforceRateLimit("cron:food-recalls", 12, 3600);
    try {
      return Response.json(await refreshFoodRecalls(adminClient()));
    } catch (cause) {
      console.error("food recalls refresh failed", { message: cause instanceof Error ? cause.message : "unknown" });
      throw new HttpError(500, "internal", "food recalls refresh failed", { cause });
    }
  } catch (e) {
    return jsonError(e);
  }
}

export const GET = run;
export const POST = run;

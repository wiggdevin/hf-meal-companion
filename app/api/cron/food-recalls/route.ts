/** GET|POST /api/cron/food-recalls — daily cron refreshing openFDA food enforcement reports. */
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { refreshFoodRecalls } from "@/lib/server/food-recalls";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCronSecret, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function run(req: Request): Promise<Response> {
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("cron:food-recalls", 12, 3600);
    try {
      return Response.json(await refreshFoodRecalls(adminClient()));
    } catch (cause) {
      console.error("food recalls refresh failed", { message: cause instanceof Error ? cause.message : "unknown" });
      throw new HttpError(500, "internal", "food recalls refresh failed", { cause });
    }
  });
}

export const GET = run;
export const POST = run;

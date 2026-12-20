import { HttpError, requireUser } from "@/lib/server/auth";
import { enforceInstanceRateLimit, enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    // W047: in-memory pre-auth guard; shared count is per account.
    await enforceInstanceRateLimit(`foods:diet:pre:ip:${requestIp(req)}`, 120, 60);
    const { client, userId } = await requireUser(req);
    await enforceRateLimit(`foods:diet:${userId}`, 30, 60, "fail_open");
    const { data, error } = await client.from("user_settings").select("diet_prefs,rev").eq("user_id", userId).maybeSingle();
    if (error) throw new HttpError(503, "diet_unavailable", "Diet settings could not load.");
    if (!data) throw new HttpError(409, "profile_required", "Finish your profile first.");
    return noStoreJson({ dietPrefs: data.diet_prefs, rev: data.rev });
  });
}

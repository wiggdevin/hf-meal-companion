/** GET /api/foods/taste — caller's eaten history as taste evidence with Favor eligibility. */
import { accountDay } from "@/lib/server/account-day";
import { requireUser } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { accountTaste, DEFAULT_TASTE_PORTS } from "@/lib/server/taste-admission";
import { favorableResolver } from "@/lib/server/taste-favor";
import { noStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`foods-taste:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`foods-taste:${userId}`, 20, 60);
    const day = await accountDay(client, userId, {
      purpose: "GET /api/foods/taste",
      clientDay: new URL(req.url).searchParams.get("date"),
    });
    return noStoreJson(await accountTaste(
      client, userId, day.date, DEFAULT_TASTE_PORTS, new Date(), favorableResolver(client, userId),
    ));
  });
}

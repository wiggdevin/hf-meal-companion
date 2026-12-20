/** POST /api/foods/favor — favors one "Eaten often" identity from the caller's taste history. */
import { z } from "zod";
import { accountDay } from "@/lib/server/account-day";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { favorTasteKey, RulesChangedError } from "@/lib/server/taste-favor";
import { noStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FavorRequest = z.object({ key: z.string() }).strict();

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`foods-favor:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`foods-favor:${userId}`, 30, 60);
    const { key } = await readJson(req, FavorRequest, 4 * 1024);
    const day = await accountDay(client, userId, {
      purpose: "POST /api/foods/favor",
      clientDay: new URL(req.url).searchParams.get("date"),
    });
    return noStoreJson(await favorTasteKey(client, userId, key, day.date));
  }, {
    cacheControl: "no-store",
    onError: (e) => e instanceof RulesChangedError
      ? noStoreJson({ error: e.code, message: e.message, rulesVersion: e.rulesVersion }, 409)
      : null,
  });
}

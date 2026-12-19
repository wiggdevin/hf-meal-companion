/** GET /api/foods/rules-version — freshness counters, effective food world, and next hard-rule boundary. */
import { effectiveFoodWorld } from "@/lib/foods/world/access";
import { nextRuleBoundary } from "@/lib/policy/profiles/rule-boundary";
import { requireUser } from "@/lib/server/auth";
import { readAccountProfileSets } from "@/lib/server/dietary-profiles";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { readRulesToken } from "@/lib/server/rules-clock";
import { noStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`rules-version:pre:ip:${requestIp(req)}`, 300, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`rules-version:${userId}`, 150, 60);
    const [token, settings, profiles] = await Promise.all([
      readRulesToken(client, userId),
      client.from("user_settings").select("food_world").eq("user_id", userId).maybeSingle(),
      readAccountProfileSets(client, userId).then((sets) => sets.stored, () => null),
    ]);
    const stored = settings.error ? null : (settings.data as { food_world?: unknown } | null)?.food_world;
    const boundary = profiles === null ? undefined : nextRuleBoundary(profiles, new Date());
    return noStoreJson({
      ...token,
      world: effectiveFoodWorld(stored, userId),
      ...(boundary === undefined ? {} : { ruleBoundaryAt: boundary === null ? null : boundary.toISOString() }),
    });
  });
}

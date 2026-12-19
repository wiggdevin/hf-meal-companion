/** POST /api/foods/role/advice — advisory macro-role hints for newly added member foods. */
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { adviseMemberFoodRoles, MAX_ROLE_ADVICE_FOODS } from "@/lib/server/food-role-advice";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ foodRefIds: z.array(z.uuid()).min(1).max(MAX_ROLE_ADVICE_FOODS) }).strict();

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`foods:role-advice:${userId}`, 30, 60);
    const { foodRefIds } = await readJson(req, Body, 1024);
    const advice = await adviseMemberFoodRoles(client, userId, foodRefIds);
    return Response.json({
      items: foodRefIds.map((foodRefId) => {
        const roleAdvice = advice.get(foodRefId);
        return roleAdvice ? { foodRefId, roleAdvice } : { foodRefId };
      }),
    });
  });
}

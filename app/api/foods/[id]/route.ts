import { z } from "zod";
import { HttpError, requireUser } from "@/lib/server/auth";
import { clientIp, getFoodDetail } from "@/lib/server/catalog";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WINDOW_SECONDS = 60;
const Id = z.coerce.number().int().positive();

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`foods:detail:ip:${clientIp(req)}`, 600, WINDOW_SECONDS);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`foods:detail:${userId}`, 120, WINDOW_SECONDS);
    const parsed = Id.safeParse((await ctx.params).id);
    if (!parsed.success) throw new HttpError(400, "bad_request", "The food id must be a positive integer.");
    return Response.json(await getFoodDetail(client, parsed.data, userId));
  }, { retryAfter: WINDOW_SECONDS });
}

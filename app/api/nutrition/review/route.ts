import { requireUser } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { nutritionReview } from "@/lib/server/nutrition-review";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`nutrition:review:read:${userId}`, 30, 60);
    res = Response.json(await nutritionReview(client, userId));
  } catch (error) {
    res = jsonError(error);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}

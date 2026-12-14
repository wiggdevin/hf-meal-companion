import { requireUser } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { requireDemo } from "@/lib/server/prototype-demo";
import { nutritionReview } from "@/lib/server/prototype-nutrition";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    requireDemo();
    await enforceRateLimit(`prototype:nutrition:read:${userId}`, 30, 60);
    res = Response.json(await nutritionReview(client, userId));
  } catch (error) {
    res = jsonError(error);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}

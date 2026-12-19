import { nutritionReview } from "@/lib/server/nutrition-review";
import { requireUser, enforceRateLimit, noStoreAll } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`nutrition:review:read:${userId}`, 30, 60);
  return nutritionReview(client, userId);
});

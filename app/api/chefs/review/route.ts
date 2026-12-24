/** GET|POST /api/chefs/review — for the accounts in CHEF_REVIEWER_USER_IDS; for anyone else it does not exist. */
import { chefReviewSchema } from "@/lib/chefs/schema";
import { adminClient } from "@/lib/server/admin";
import { assertChefReviewer, assertChefsOpen, chefsToReview, reviewChef } from "@/lib/server/chef-partners";
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";
import { enforceRateLimit, readJson, requireUser } from "@/app/api/shopping/_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`chefs:review:${userId}`, 120, 60);
    assertChefsOpen(); assertChefReviewer(userId);
    return privateNoStoreJson({ chefs: await chefsToReview(adminClient(), userId) });
  });
}

export async function POST(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`chefs:review:write:${userId}`, 120, 60);
    assertChefsOpen(); assertChefReviewer(userId);
    await reviewChef(adminClient(), userId, await readJson(req, chefReviewSchema, 4096));
    return privateNoStoreJson({ chefs: await chefsToReview(adminClient(), userId) });
  });
}

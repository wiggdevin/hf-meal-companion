/** GET /api/billing/membership — the signed-in account's own membership (`Membership`). */
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";
import { requireUser } from "@/lib/server/auth";
import { assertMembershipOn, ownMembership } from "@/lib/server/billing/access";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    assertMembershipOn();
    const { userId } = await requireUser(req);
    await enforceRateLimit(`billing-membership:${userId}`, 60, 60);
    return privateNoStoreJson(await ownMembership(userId));
  });
}

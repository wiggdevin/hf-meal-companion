/** GET /api/foods/world/invitation — returns `{ eligible }` with no reason exposed. */
import { adminClient } from "@/lib/server/admin";
import { requireUser } from "@/lib/server/auth";
import { invitationEligible } from "@/lib/server/food-world";
import { noStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    return noStoreJson({ eligible: await invitationEligible(adminClient(), userId) });
  });
}

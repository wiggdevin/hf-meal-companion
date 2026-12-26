/** GET /api/account/delete/enabled — returns `{ enabled }` behind session auth, with `membership: true` while memberships are on. */
import { membershipEnabled } from "@/lib/billing/config";
import { accountDeletionEnabled } from "@/lib/server/account-deletion-flag";
import { requireUser } from "@/lib/server/auth";
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    await requireUser(req);
    const enabled = accountDeletionEnabled();
    return privateNoStoreJson(enabled && membershipEnabled() ? { enabled, membership: true } : { enabled });
  });
}

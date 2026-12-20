/** GET /api/account/delete/enabled — returns `{ enabled }` flag behind session auth. */
import { accountDeletionEnabled } from "@/lib/server/account-deletion-flag";
import { requireUser } from "@/lib/server/auth";
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    await requireUser(req);
    return privateNoStoreJson({ enabled: accountDeletionEnabled() });
  });
}

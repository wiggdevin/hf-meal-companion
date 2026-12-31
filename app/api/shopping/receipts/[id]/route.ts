import { removeReceipt } from "@/lib/server/receipts";
import { enforceRateLimit, noStoreRoute, parseUuid, requireUser } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Removes the prices of one receipt. Works also while reading receipts is off, and without Shopping: a person can always take theirs back. */
export const DELETE = (req: Request, { params }: { params: Promise<{ id: string }> }) => noStoreRoute(async () => {
  const { userId } = await requireUser(req);
  await enforceRateLimit(`receipts:remove:${userId}`, 20, 60);
  await removeReceipt(userId, parseUuid((await params).id));
  return { ok: true };
});

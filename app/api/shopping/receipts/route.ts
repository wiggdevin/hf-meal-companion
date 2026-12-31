/** POST /api/shopping/receipts: reads one photo of a receipt, deletes the photo, and answers with lines to check. PUT saves the checked lines. GET lists what was saved. PATCH shares all of it, or stops that. */
import { z } from "zod";
import { MEDIA_PATH } from "@/lib/capture/types";
import { adminClient } from "@/lib/server/admin";
import { assertReceiptScanEnabled, dayOf, draftReceipt, listReceipts, ReceiptBody, saveReceipt } from "@/lib/server/receipts";
import { assertSharedPricesEnabled, shareReceipts } from "@/lib/server/shared-prices";
import { enforceRateLimit, noStoreRoute, readJson, requireRecipeUser, requireUser, NO_STORE } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 45;
/** `agreed`: the person was told what happens to the photo, and said yes. */
const Photo = z.strictObject({ mediaPath: z.string().max(200).regex(MEDIA_PATH), agreed: z.literal(true), today: z.string().max(10).optional() });

export const POST = (req: Request) => noStoreRoute(async () => {
  const { userId } = await requireRecipeUser(req);
  assertReceiptScanEnabled();
  const { mediaPath, today } = await readJson(req, Photo, 1024);
  return draftReceipt(adminClient(), userId, { mediaPath, today: dayOf(today), admit: async () => {
    await enforceRateLimit(`receipts:read:${userId}`, 5, 60);
    await enforceRateLimit(`receipts:read:day:${userId}`, 20, 86_400);
  } });
});
export const PUT = (req: Request) => noStoreRoute(async () => {
  const { userId } = await requireRecipeUser(req);
  assertReceiptScanEnabled();
  await enforceRateLimit(`receipts:save:${userId}`, 20, 60);
  await enforceRateLimit(`receipts:save:day:${userId}`, 60, 86_400);
  const { created, receipt } = await saveReceipt(userId, await readJson(req, ReceiptBody, 48 * 1024));
  return Response.json(receipt, { status: created ? 201 : 200, headers: { "Cache-Control": NO_STORE } });
});
/** Works also while reading receipts is off, and without Shopping: a person can always see what they gave, and take it back. */
export const GET = (req: Request) => noStoreRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`receipts:list:${userId}`, 30, 60);
  return { receipts: await listReceipts(client, userId) };
});
/** Stopping works for everybody and at any time. */
export const PATCH = (req: Request) => noStoreRoute(async () => {
  const { userId } = await requireUser(req);
  await enforceRateLimit(`receipts:share:${userId}`, 20, 60);
  const { shared } = await readJson(req, z.strictObject({ shared: z.boolean() }), 256);
  if (shared) { await requireRecipeUser(req); assertReceiptScanEnabled(); assertSharedPricesEnabled(); }
  return { shared, foods: await shareReceipts(userId, null, shared) };
});

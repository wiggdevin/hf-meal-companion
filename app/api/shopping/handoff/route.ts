import { listHandoffSessions, recordHandoffSession } from "@/lib/server/shopping-handoff";
import { loadShoppingRuleContext } from "@/lib/server/shopping-rule-marks";
import { dateIn } from "@/lib/shopping/focus";
import { currentWindowChecked } from "@/lib/shopping/labels";
import { getPeriod } from "@/lib/shopping/repository";
import { buildRetailerHandoffPayload, findRetailer, handoffRequestSchema } from "@/lib/shopping/retailer-handoff";
import { utcDay } from "@/lib/shopping/shared";
import { id as uuidSchema } from "@/lib/shopping/validation";
import { assertId, HttpError, requireRecipeUser, enforceRateLimit, readJson, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-handoff-read:${userId}`, 60, 60);
    const raw = new URL(req.url).searchParams.get("periodId");
    const periodId = raw ? assertId(uuidSchema, raw, "Invalid period ID.") : undefined;
    return { sessions: await listHandoffSessions(client, userId, periodId) };
  });
}
export async function POST(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-handoff-write:${userId}`, 20, 60);
    const body = await readJson(req, handoffRequestSchema, 2048);
    const retailer = findRetailer(body.retailerKey);
    if (!retailer || !retailer.supportedChannels.includes(body.channel)) {
      throw new HttpError(400, "unsupported_channel",
        `${retailer?.label ?? "This retailer"} does not support ${body.channel.replace("_", " ")} handoff.`);
    }
    const snapshot = await getPeriod(client, userId, body.periodId);
    if (!snapshot.readComplete) {
      throw new HttpError(503, "shopping_incomplete_read",
        "Your full shopping list could not be read. Refresh before preparing a retailer handoff.");
    }
    // As on the list screen: a monthly list is ticked per week, a shorter one per item.
    const { startDate, endDate, timezone } = snapshot.period, today = dateIn(new Date().toISOString(), timezone);
    const windows = utcDay(endDate) - utcDay(startDate) >= 27 ? snapshot.purchaseWindows : [];
    const lines = snapshot.lines.map((line) => ({ ...line, checked: currentWindowChecked(line.id, windows, today) ?? line.checked }))
      .filter((line) => !line.checked);
    const ruleContext = await loadShoppingRuleContext(client, userId, lines);
    const handoff = buildRetailerHandoffPayload({
      periodId: snapshot.period.id, retailerKey: body.retailerKey, storePlaceId: body.storePlaceId ?? null,
      channel: body.channel, lines, windows, ruleContext,
    });
    const session = await recordHandoffSession(client, {
      userId, periodId: snapshot.period.id, retailerKey: handoff.retailerKey, storePlaceId: handoff.storePlaceId,
      channel: handoff.channel, matchedCount: handoff.matchedCount, uncoveredCount: handoff.uncoveredCount,
    });
    return { session, handoff, isOrderReceipt: false };
  }, 201);
}

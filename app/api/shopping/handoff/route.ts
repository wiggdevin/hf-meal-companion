import { HttpError } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requireRecipeUser } from "@/lib/server/recipe-access";
import { listHandoffSessions, recordHandoffSession } from "@/lib/server/shopping-handoff";
import { loadShoppingRuleContext } from "@/lib/server/shopping-rule-marks";
import { getPeriod } from "@/lib/shopping/repository";
import {
  buildRetailerHandoffPayload,
  findRetailer,
  handoffRequestSchema,
} from "@/lib/shopping/retailer-handoff";
import { id as uuidSchema } from "@/lib/shopping/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-handoff-read:${userId}`, 60, 60);
    const periodId = new URL(req.url).searchParams.get("periodId") ?? undefined;
    if (periodId && !uuidSchema.safeParse(periodId).success) {
      throw new HttpError(400, "bad_request", "Invalid period ID.");
    }
    const sessions = await listHandoffSessions(client, userId, periodId);
    return Response.json({ sessions }, { headers: NO_STORE });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-handoff-write:${userId}`, 20, 60);
    const body = await readJson(req, handoffRequestSchema, 2048);

    const retailer = findRetailer(body.retailerKey);
    if (!retailer || !retailer.supportedChannels.includes(body.channel)) {
      throw new HttpError(
        400,
        "unsupported_channel",
        `${retailer?.label ?? "This retailer"} does not support ${body.channel.replace("_", " ")} handoff.`,
      );
    }

    const snapshot = await getPeriod(client, userId, body.periodId);
    if (!snapshot.readComplete) {
      throw new HttpError(
        503,
        "shopping_incomplete_read",
        "Your full shopping list could not be read. Refresh before preparing a retailer handoff.",
      );
    }

    const openLines = snapshot.lines.filter((line) => !line.checked);
    const ruleContext = await loadShoppingRuleContext(client, userId, openLines);
    const handoff = buildRetailerHandoffPayload({
      periodId: snapshot.period.id,
      retailerKey: body.retailerKey,
      storePlaceId: body.storePlaceId ?? null,
      channel: body.channel,
      lines: snapshot.lines,
      ruleContext,
    });

    // Audit the outbound handoff session strictly as a non-receipt (`is_order_receipt = false`).
    // Never mutates shopping_lines or shopping_pantry.
    const session = await recordHandoffSession(client, {
      userId,
      periodId: snapshot.period.id,
      retailerKey: handoff.retailerKey,
      storePlaceId: handoff.storePlaceId,
      channel: handoff.channel,
      matchedCount: handoff.matchedCount,
      uncoveredCount: handoff.uncoveredCount,
    });

    return Response.json(
      { session, handoff, isOrderReceipt: false },
      { status: 201, headers: NO_STORE },
    );
  } catch (error) {
    return jsonError(error);
  }
}

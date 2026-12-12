/**
 * GET /api/nutrition/dynamic?date=YYYY-MM-DD[&today=YYYY-MM-DD&tz=Area/City] — JWT, 30/min/user.
 *
 * The Liquid Dynamic Nutrition read for one date (lib/server/dynamic-nutrition.ts). A read only:
 * the server target revision stays the baseline and nothing here writes it. `today` and `tz` are
 * the phone's own day and zone (lib/server/account-day.ts), used to measure how much of the day
 * has passed. A held account (a pace hold, under 18, or eligibility that could not be read)
 * answers `status: "held"` with no numbers.
 */
import { HttpError, requireUser } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { isCalendarDate } from "@/lib/server/validate";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, accountDay } from "@/lib/server/account-day";
import { dynamicNutritionFor } from "@/lib/server/dynamic-nutrition";
import { isIanaTimeZone } from "@/lib/health/contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`nutrition:dynamic:user:${userId}`, 30, 60);
    const url = new URL(req.url);
    const date = url.searchParams.get("date") ?? "";
    if (!isCalendarDate(date)) throw new HttpError(400, "bad_request", "date must be YYYY-MM-DD.");
    const tz = url.searchParams.get("tz");
    const requestZone = tz && isIanaTimeZone(tz) ? tz : null;
    const now = new Date();
    const day = await accountDay(client, userId, { purpose: "dynamicNutrition",
      clientDay: url.searchParams.get("today"), requestZone, now });
    const zone = requestZone ?? day.zone ?? ACCOUNT_DAY_LAST_RESORT_ZONE;
    const result = await dynamicNutritionFor(client, userId, { date, today: day.date, zone, now });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}

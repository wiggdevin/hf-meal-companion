import { isIanaTimeZone } from "@/lib/health/contract";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, accountDay } from "@/lib/server/account-day";
import { dynamicNutritionFor } from "@/lib/server/dynamic-nutrition";
import { isCalendarDate } from "@/lib/server/validate";
import { HttpError, requireUser, enforceRateLimit, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`nutrition:dynamic:user:${userId}`, 30, 60);
  const params = new URL(req.url).searchParams;
  const date = params.get("date") ?? "";
  if (!isCalendarDate(date)) throw new HttpError(400, "bad_request", "date must be YYYY-MM-DD.");
  const tz = params.get("tz");
  const requestZone = tz && isIanaTimeZone(tz) ? tz : null;
  const now = new Date();
  const asked = { purpose: "dynamicNutrition", requestZone, now };
  const day = await accountDay(client, userId, { ...asked, clientDay: params.get("today") });
  // The phone's own day names no zone. Without a usable `tz` the account's zone comes before the logged last resort.
  const zone = requestZone ?? day.zone ?? (await accountDay(client, userId, asked)).zone;
  return dynamicNutritionFor(client, userId, {
    date, today: day.date, zone: zone ?? ACCOUNT_DAY_LAST_RESORT_ZONE, now,
  });
});

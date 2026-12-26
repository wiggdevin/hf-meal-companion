/** GET /api/reports/advanced?date=YYYY-MM-DD — the advanced report (`AdvancedReport`), for members. `date` is the phone's own day. */
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";
import { accountDay } from "@/lib/server/account-day";
import { requireUser } from "@/lib/server/auth";
import { assertMembershipOn, requirePaidFeature } from "@/lib/server/billing/access";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { advancedReport } from "@/lib/server/reports/advanced";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    assertMembershipOn();
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`advanced-report:${userId}`, 20, 60);
    // Before any of the account's food or weight is read.
    await requirePaidFeature(userId, "advanced_reports");
    const { date } = await accountDay(client, userId, {
      purpose: "GET /api/reports/advanced", clientDay: new URL(req.url).searchParams.get("date"),
    });
    return privateNoStoreJson(await advancedReport(client, userId, date, req.signal));
  });
}

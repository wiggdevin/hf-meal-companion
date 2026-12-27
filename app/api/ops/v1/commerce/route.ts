/** GET /api/ops/v1/commerce — the money and member totals of one calendar month (UTC), never anything about one account. */
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { acceptsProviderMode } from "@/lib/billing/config";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { commerceSummary, monthOf, type Period } from "@/lib/server/billing/ledger";
import { requireOpsKey } from "@/lib/server/ops-auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** So long the month before is reported again, because its last numbers come only after its end. */
const CLOSING_DAYS = 3;

/** `?month=2040-01`, or by itself: the running month, and in the first days of a month the one before. */
function periodOf(req: Request, now: number): Period {
  const month = new URL(req.url).searchParams.get("month");
  if (month === null) return monthOf(now, new Date(now).getUTCDate() <= CLOSING_DAYS ? -1 : 0);
  const start = /^20\d{2}-(0[1-9]|1[0-2])$/.test(month) ? Date.parse(`${month}-01T00:00:00Z`) : NaN;
  if (!(start <= now)) throw new HttpError(400, "invalid_month", "Not a month that has begun.");
  return monthOf(start);
}

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await requireOpsKey(req, "commerce.read");
    await enforceRateLimit(`ops-commerce:ip:${requestIp(req)}`, 60, 60);
    const now = Date.now();
    const period = periodOf(req, now);
    const mode = acceptsProviderMode(true) ? "live" : "test";
    const summary = await commerceSummary(adminClient(), { provider: "stripe", mode }, period, now);
    if (!summary) throw new HttpError(503, "not_checked_yet", "This month was not compared with the provider yet.");
    // The caller refuses an answer with any other field.
    return noStoreJson(summary);
  });
}

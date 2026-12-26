import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { acceptsProviderMode, type BillingEnv } from "@/lib/billing/config";
import { HttpError } from "@/lib/server/auth";

/** A smaller group could point at a person. The database already leaves these out; the shape below refuses one that got through. */
export const SMALLEST_GROUP = 10;
const READ_TIMEOUT_MS = 8_000;
const DAY_MS = 24 * 60 * 60_000;

const count = z.int().min(SMALLEST_GROUP).nullable();
/** Every step that is counted. There is no other one, and no free text. */
const Rows = z.array(z.strictObject({
  campaign_ref: z.string().regex(/^campaign_[0-9a-f]{32}$/).nullable(),
  visits: count, signups: count, checkouts: count, paid: count,
})).max(500);

export type FunnelV1 = {
  version: 1;
  periodStart: string;
  periodEnd: string;
  /** campaignRef null = without a campaign. A count is null below SMALLEST_GROUP, zero included. */
  rows: { campaignRef: string | null; visits: number | null; signups: number | null; checkouts: number | null; paid: number | null }[];
  observedAt: string;
};

/** The last whole week, Monday to Monday in UTC. */
export function lastWeek(now: Date): { start: Date; end: Date } {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const end = midnight - ((now.getUTCDay() + 6) % 7) * DAY_MS;
  return { start: new Date(end - 7 * DAY_MS), end: new Date(end) };
}

const unavailable = (code: string) => new HttpError(503, "funnel_unavailable", "The counts are not available.", { cause: { code } });

/** The period is fixed here and cannot be asked for: overlapping periods would give small groups away. */
export async function readFunnel(admin: SupabaseClient, now: Date, env: BillingEnv = process.env): Promise<FunnelV1> {
  const { start, end } = lastWeek(now);
  const { data, error } = await admin.rpc("campaign_funnel", {
    p_week_start: start.toISOString().slice(0, 10), p_mode: acceptsProviderMode(true, env) ? "live" : "test",
  }).abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
  if (error) throw unavailable(error.code || "no_answer");
  const rows = Rows.safeParse(data);
  if (!rows.success) throw unavailable("unexpected_shape");
  return {
    version: 1, periodStart: start.toISOString(), periodEnd: end.toISOString(),
    rows: rows.data.map(({ campaign_ref: campaignRef, visits, signups, checkouts, paid }) => ({ campaignRef, visits, signups, checkouts, paid })),
    observedAt: now.toISOString(),
  };
}

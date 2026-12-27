import "server-only";
// Which campaign link brought a visit or a new account. Nothing is stored on the visitor's device: the
// reference travels in the address, and a visit is only a number that goes up by one.
import { membershipEnabled, type BillingEnv } from "@/lib/billing/config";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";

/** `/pricing?campaign=campaign_<32 hex characters>` */
export const CAMPAIGN_PARAM = "campaign";
const CAMPAIGN = /^campaign_[0-9a-f]{32}$/;
const WRITE_TIMEOUT_MS = 2_000;
/** One address cannot raise a number by reloading. People behind one shared address are undercounted. */
const VISITS_PER_HOUR = 5;

/** The campaign reference, or null for anything else, so no free text from an address is ever stored. */
export const campaignRef = (value: unknown): string | null =>
  typeof value === "string" && CAMPAIGN.test(value) ? value : null;

export type Arrival = {
  headers: Headers;
  /** The value of CAMPAIGN_PARAM as it came. */
  campaign: unknown;
  /** From the session, never from the request. Null for someone who is not signed in. */
  userId: string | null;
};

const isPrefetch = (headers: Headers): boolean =>
  headers.has("next-router-prefetch") || /prefetch|prerender/.test(`${headers.get("sec-purpose")} ${headers.get("purpose")}`);

/**
 * Counts somebody who opened a public page. Signed out: one visit. Signed in: remembers the campaign when
 * the account is new, so the page a person returns to after signing up has to keep CAMPAIGN_PARAM.
 *
 * Never throws and never holds a page back for long: a lost count is better than a failed page. Does nothing
 * while membership is off.
 */
export async function recordArrival(arrival: Arrival, env: BillingEnv = process.env): Promise<void> {
  if (!membershipEnabled(env) || isPrefetch(arrival.headers)) return;
  const ref = campaignRef(arrival.campaign);
  const { userId } = arrival;
  if (userId !== null && ref === null) return;
  try {
    if (userId === null) {
      const ip = arrival.headers.get("x-real-ip")?.trim() || "unknown";
      await enforceRateLimit(`campaign-visit:ip:${ip}`, VISITS_PER_HOUR, 3600);
    }
    const write = userId === null ? adminClient().rpc("campaign_count_visit", { p_campaign_ref: ref })
      : adminClient().rpc("campaign_note_signup", { p_user_id: userId, p_campaign_ref: ref });
    const { error } = await write.abortSignal(AbortSignal.timeout(WRITE_TIMEOUT_MS));
    if (error) console.error("campaign count not written", { code: error.code });
  } catch (e) {
    if (e instanceof HttpError && e.status === 429) return;
    console.error("campaign count not written", { error: e instanceof Error ? e.name : "unknown" });
  }
}

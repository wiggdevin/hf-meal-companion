import "server-only";
import type { Membership, ProviderSubscription } from "@/lib/billing/contracts";

/** The states a stored subscription can have. "free" is an account with no subscription at all. */
export type SubscriptionState = Exclude<Membership["status"], "free">;

/** How long access goes on after a payment failed, while the provider tries again. */
export const GRACE_MS = 7 * 24 * 60 * 60_000;
/** How long access outlasts a paid period that should renew, so that a late renewal event closes nobody out. */
export const RENEWAL_SLACK_MS = 24 * 60 * 60_000;

export type Transition = {
  state: SubscriptionState;
  paymentFailedAt: string | null;
  graceUntil: string | null;
  /** When access ends by itself, even if no later event arrives. Null: no access. */
  accessUntil: string | null;
};

/** The provider said something this server cannot turn into a state. Nothing changes until it can. */
export class UnreadableState extends Error {
  constructor(what: "status" | "period") {
    super(`billing subscription has an unreadable ${what}`);
    this.name = "UnreadableState";
  }
}

const later = (iso: string, ms: number): string => new Date(Date.parse(iso) + ms).toISOString();

/**
 * What one provider state means here. Pure: "now" is `providerTime`, so a repeat gives the same answer.
 *
 * - `failedAt` is the stored `payment_failed_at`. The grace period counts from the first failure, not from
 *   each new try. A failure from before the paid period is an older, settled one.
 * - `moneyBack`: the payment for the running period was refunded or is disputed in full. The subscription
 *   goes on at the provider, but gives no access until a payment stands again.
 */
export function transition(
  current: ProviderSubscription, failedAt: string | null, moneyBack = false,
): Transition {
  const without = (state: SubscriptionState, paymentFailedAt: string | null = null, graceUntil: string | null = null) =>
    ({ state, paymentFailedAt, graceUntil, accessUntil: null });
  if (current.endedAt !== null) return without("expired");

  switch (current.status) {
    case "active": case "trialing": {
      if (current.paidThrough === null) throw new UnreadableState("period");
      if (moneyBack) return without("suspended");
      const accessUntil = current.cancelAtPeriodEnd ? current.paidThrough : later(current.paidThrough, RENEWAL_SLACK_MS);
      return { state: "active", paymentFailedAt: null, graceUntil: null, accessUntil };
    }
    case "past_due": case "unpaid": {
      const { paidThrough } = current;
      const known = failedAt !== null && (paidThrough === null || Date.parse(failedAt) >= Date.parse(paidThrough));
      const first = known ? new Date(failedAt).toISOString() : current.providerTime;
      const graceUntil = later(first, GRACE_MS);
      // "unpaid": the provider has given up trying.
      const over = current.status === "unpaid" || Date.parse(current.providerTime) >= Date.parse(graceUntil);
      if (over || moneyBack) return without("suspended", first, graceUntil);
      return { state: "grace", paymentFailedAt: first, graceUntil, accessUntil: graceUntil };
    }
    case "paused": return without("suspended");
    case "incomplete": return without("pending");
    case "canceled": case "incomplete_expired": return without("expired");
    default: throw new UnreadableState("status");
  }
}

/** Membership and billing contracts. Types only: safe to import from the client and the server. */

export type Tier = "free" | "individual" | "household";

export type PaidFeature = "advanced_reports" | "adaptive_coaching" | "price_optimization" | "shared_planning";

/** What an account may know about its own membership. Holds no provider reference. */
export type Membership = {
  tier: Tier;
  status: "free" | "pending" | "active" | "grace" | "suspended" | "expired";
  effectiveUntil: string | null;
  cancelAtPeriodEnd: boolean;
  features: readonly PaidFeature[];
  revision: number;
};

/** Whether an account can ask for its first payment back. The amount is there only while it can. */
export type RefundOffer = {
  state: "none" | "available" | "asked" | "refunded";
  /** Integer minor units. */
  amountMinor: number | null;
  /** Three capital letters. */
  currency: string | null;
};

/** Totals for one period, in integer minor units. Never per account. */
export type CommerceSummaryV1 = {
  version: 1;
  /** Which provider mode the totals come from. Test totals are never income. */
  mode: "test" | "live";
  periodStart: string;
  periodEnd: string;
  currency: "USD";
  activeSubscriptions: number;
  newSubscriptions: number;
  cancellations: number;
  grossMinor: number;
  refundMinor: number;
  disputeMinor: number;
  feeMinor: number;
  taxMinor: number;
  settledMinor: number;
  reconciled: boolean;
  observedAt: string;
};

/** A support case as metadata only: no message text, account or contact detail. */
export type CaseSummaryV1 = {
  ref: string;
  revision: number;
  category: "account_access" | "billing" | "cancellation" | "technical" | "restricted" | "unknown";
  status: "open" | "waiting" | "resolved" | "escalated";
  priority: "normal" | "urgent";
  allowedTemplates: readonly string[];
};

/** What one price charges, as the provider has it. Holds only a price that can be sold as a membership. */
export type ProviderPrice = {
  /** Integer minor units. */
  amountMinor: number;
  /** Three capital letters. */
  currency: string;
  interval: "day" | "week" | "month" | "year";
  /** 3 with "month" means every three months. */
  intervalCount: number;
};

export type ProviderSubscription = {
  ref: string;
  customerRef: string;
  priceRef: string;
  /** Our own random checkout id, from the subscription's metadata. Ties a first purchase to its account. */
  checkoutRef: string | null;
  /** The provider's own word for the state; the server maps it to a `Membership` status. */
  status: string;
  paidThrough: string | null;
  cancelAtPeriodEnd: boolean;
  /** When the subscription first began. Never changes, unlike `providerTime`. */
  startedAt: string;
  /** When the subscription ended for good, or null while it has not. */
  endedAt: string | null;
  /** When the provider said this. An older value never overwrites a newer one. */
  providerTime: string;
  /** False for a test-mode object, which never gives access in production. */
  live: boolean;
};

/** A verified event, reduced to what says which object to read again. Never the raw payload. */
export type ProviderEvent = {
  ref: string;
  type: string;
  objectRef: string;
  createdAt: string;
  live: boolean;
};

/**
 * One movement of money at the provider. Amounts are signed integer minor units: money that leaves the
 * balance is negative. Refunds and disputes appear here only, because they do not change a subscription.
 */
export type ProviderMovement = {
  ref: string;
  /** "adjustment" is anything the other kinds do not name, so that no movement is dropped. */
  kind: "charge" | "refund" | "dispute" | "fee" | "payout" | "adjustment";
  status: "pending" | "available" | "failed";
  /** Null for a movement of no single customer or subscription, such as a payout. */
  customerRef: string | null;
  subscriptionRef: string | null;
  /** The provider object behind the movement: the charge, refund, dispute or payout. */
  sourceRef: string | null;
  /** The charge this money belongs to: itself for a charge, the one given back for a refund or dispute, else null. */
  chargeRef: string | null;
  grossMinor: number;
  feeMinor: number;
  taxMinor: number;
  netMinor: number;
  /** Three capital letters. */
  currency: string;
  occurredAt: string;
  availableAt: string | null;
  /** The payout that carried the money to the bank, once there is one. */
  payoutRef: string | null;
  live: boolean;
};

/** Either what stands behind one event's `objectRef`, or a period: `from` included, `to` excluded. */
export type MovementQuery = { objectRef: string } | { from: string; to: string };

export interface BillingProvider {
  checkout(input: {
    checkoutRef: string;
    priceRef: string;
    customerRef?: string;
    idempotencyKey: string;
  }): Promise<{ sessionRef: string; url: string }>;
  /** Throws for a price that is switched off, does not renew, has no fixed amount or is of the other mode. */
  price(priceRef: string): Promise<ProviderPrice>;
  portal(customerRef: string): Promise<{ url: string }>;
  retrieve(subscriptionRef: string): Promise<ProviderSubscription>;
  /** Ends the subscription now, with no later renewal. One that has already ended is returned as it is. */
  cancel(subscriptionRef: string, idempotencyKey: string): Promise<ProviderSubscription>;
  /**
   * The payment behind the subscription's newest invoice, as an `objectRef` for `movements`. Null while that
   * invoice has no successful payment: not paid yet, failed, or nothing to pay.
   */
  currentPayment(subscriptionRef: string): Promise<string | null>;
  /**
   * The customer's only payment, when all of it can go back now: collected in full for a subscription, nothing given
   * back or disputed, and every subscription ended or set to end with the paid period. Null when any of that is not so.
   */
  refundable(customerRef: string): Promise<{ chargeRef: string; amountMinor: number; currency: string } | null>;
  /** One page of movements. Pass `nextCursor` back with the same query until it is null. */
  movements(query: MovementQuery, cursor?: string): Promise<{
    movements: readonly ProviderMovement[];
    nextCursor: string | null;
  }>;
  /** Throws when the signature does not match the raw body. */
  verifyEvent(raw: Uint8Array, signature: string): ProviderEvent;
}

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

/** Totals for one period, in integer minor units. Never per account. */
export type CommerceSummaryV1 = {
  version: 1;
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

export type ProviderSubscription = {
  ref: string;
  customerRef: string;
  priceRef: string;
  /** The provider's own word for the state; the server maps it to a `Membership` status. */
  status: string;
  paidThrough: string | null;
  cancelAtPeriodEnd: boolean;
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

export interface BillingProvider {
  checkout(input: {
    checkoutRef: string;
    priceRef: string;
    customerRef?: string;
    idempotencyKey: string;
  }): Promise<{ sessionRef: string; url: string }>;
  portal(customerRef: string): Promise<{ url: string }>;
  retrieve(subscriptionRef: string): Promise<ProviderSubscription>;
  /** Throws when the signature does not match the raw body. */
  verifyEvent(raw: Uint8Array, signature: string): ProviderEvent;
}

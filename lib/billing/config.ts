import "server-only";
import { PAID_TIERS, PLANS, isPaidTier, type PaidTier } from "@/lib/billing/catalog";

export type BillingEnv = {
  MEMBERSHIP_ENABLED?: string;
  STRIPE_PRICE_INDIVIDUAL?: string;
  STRIPE_PRICE_HOUSEHOLD?: string;
  HOUSEHOLD_PLAN_ENABLED?: string;
  REFUND_REQUEST_DAYS?: string;
  VERCEL_ENV?: string;
  NODE_ENV?: string;
};

const PRICE_VARIABLE = {
  individual: "STRIPE_PRICE_INDIVIDUAL",
  household: "STRIPE_PRICE_HOUSEHOLD",
} as const satisfies Record<PaidTier, keyof BillingEnv>;

/**
 * The provider mode for each environment where membership may be on. Any other one, a preview above all,
 * has none: previews share the production project's public database address.
 */
const providerMode = (env: BillingEnv): "live" | "test" | null => {
  switch (env.VERCEL_ENV || "development") {
    case "production": return "live";
    case "development": return "test";
    default: return null;
  }
};

/** The one switch for everything about membership. Off unless exactly "1" in a named environment. */
export const membershipEnabled = (env: BillingEnv = process.env): boolean =>
  env.MEMBERSHIP_ENABLED === "1" && providerMode(env) !== null;

/** Live provider objects in production only, test-mode objects in development only, neither in a preview. */
export const acceptsProviderMode = (live: boolean, env: BillingEnv = process.env): boolean =>
  providerMode(env) === (live ? "live" : "test");

const configuredPrice = (tier: PaidTier, env: BillingEnv): string | null => {
  const ref = env[PRICE_VARIABLE[tier]]?.trim() ?? "";
  return /^price_[A-Za-z0-9_]+$/.test(ref) ? ref : null;
};

/**
 * The price the server charges for a tier, or null when it cannot be sold: switch off, unknown tier,
 * plan not offered, price missing or malformed, or one price configured for two tiers.
 */
export function priceForTier(tier: unknown, env: BillingEnv = process.env): string | null {
  if (!membershipEnabled(env) || !isPaidTier(tier) || !PLANS[tier].offered) return null;
  const ref = configuredPrice(tier, env);
  const shared = PAID_TIERS.some((other) => other !== tier && configuredPrice(other, env) === ref);
  return shared ? null : ref;
}

/** The households' own switch, on top of the membership switch. Off unless exactly "1": no sale, no seat, no query. */
export const householdEnabled = (env: BillingEnv = process.env): boolean =>
  env.HOUSEHOLD_PLAN_ENABLED === "1" && membershipEnabled(env);

/**
 * The price of the household plan, or null when it cannot be sold: switched off, no valid price, or the price of
 * the other plan. Only the household route sells it: `priceForTier`, the pricing page and the general checkout do not.
 */
export function householdPrice(env: BillingEnv = process.env): string | null {
  const ref = householdEnabled(env) ? configuredPrice("household", env) : null;
  return ref === configuredPrice("individual", env) ? null : ref;
}

/**
 * How many days after the first payment a customer may ask for it back, or null: no button and no list. Null
 * unless it is a whole number from 1 to 365 and membership is on.
 */
export function refundRequestDays(env: BillingEnv = process.env): number | null {
  const text = env.REFUND_REQUEST_DAYS?.trim() ?? "";
  const days = /^[1-9]\d{0,2}$/.test(text) ? Number(text) : 0;
  return membershipEnabled(env) && days >= 1 && days <= 365 ? days : null;
}

/**
 * The tier a provider price is sold as now, or null for every other value. Null does not mean "not paid":
 * a price that is no longer sold gives null too. A running subscription therefore keeps its stored tier
 * and raises an alert; a changed price never takes access away.
 */
export function tierForPrice(priceRef: unknown, env: BillingEnv = process.env): PaidTier | null {
  if (typeof priceRef !== "string" || priceRef === "") return null;
  if (householdPrice(env) === priceRef) return "household";
  return PAID_TIERS.find((tier) => priceForTier(tier, env) === priceRef) ?? null;
}

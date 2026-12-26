import "server-only";
import { PAID_TIERS, PLANS, isPaidTier, type PaidTier } from "@/lib/billing/catalog";

export type BillingEnv = {
  MEMBERSHIP_ENABLED?: string;
  STRIPE_PRICE_INDIVIDUAL?: string;
  STRIPE_PRICE_HOUSEHOLD?: string;
  VERCEL_ENV?: string;
  NODE_ENV?: string;
};

const PRICE_VARIABLE = {
  individual: "STRIPE_PRICE_INDIVIDUAL",
  household: "STRIPE_PRICE_HOUSEHOLD",
} as const satisfies Record<PaidTier, keyof BillingEnv>;

/**
 * The one switch for everything about membership. Off unless exactly "1", and always off in a preview
 * deployment, because previews share the production project's public database address.
 */
export const membershipEnabled = (env: BillingEnv = process.env): boolean =>
  env.MEMBERSHIP_ENABLED === "1" && env.VERCEL_ENV !== "preview";

/** Production accepts live provider objects only; everywhere else accepts test-mode objects only. */
export const acceptsProviderMode = (live: boolean, env: BillingEnv = process.env): boolean =>
  live === (env.VERCEL_ENV === "production");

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

/** The tier a provider price pays for, or null for any price this deployment does not sell. */
export const tierForPrice = (priceRef: string, env: BillingEnv = process.env): PaidTier | null =>
  PAID_TIERS.find((tier) => priceForTier(tier, env) === priceRef) ?? null;

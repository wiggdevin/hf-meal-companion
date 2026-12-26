import type { PaidFeature, Tier } from "@/lib/billing/contracts";

export type PaidTier = Exclude<Tier, "free">;

type Plan = {
  /** False: the pricing page and the general checkout never sell it. The household plan has its own route and switch. */
  offered: boolean;
  features: readonly PaidFeature[];
};

/**
 * What each tier includes. A feature is listed only once the server enforces it. Amounts and provider
 * price ids are not here: the provider owns the amount and `lib/billing/config.ts` reads the id.
 */
export const PLANS = {
  free: { offered: true, features: [] },
  individual: { offered: true, features: ["advanced_reports"] },
  household: { offered: false, features: ["advanced_reports", "shared_planning"] },
} as const satisfies Record<Tier, Plan>;

export const PAID_TIERS = ["individual", "household"] as const satisfies readonly PaidTier[];

/** Accepts only the exact name of a paid tier; use it on anything that came from a request. */
export const isPaidTier = (value: unknown): value is PaidTier => PAID_TIERS.some((tier) => tier === value);

export const featuresFor = (tier: Tier): readonly PaidFeature[] => PLANS[tier].features;

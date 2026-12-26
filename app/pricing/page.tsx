import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Pricing from "@/components/billing/Pricing";
import { membershipEnabled, priceForTier } from "@/lib/billing/config";
import { planPrice } from "@/lib/server/billing/plan-price";

export const metadata: Metadata = { title: "Pricing" };

/** Public: read before an account exists. It reads the configuration and the price, never an account or a table. */
export default async function PricingPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!membershipEnabled()) notFound();
  const { plan } = await searchParams;
  const priceRef = priceForTier("individual");
  const price = priceRef === null ? null : await planPrice(priceRef);
  return <Pricing available={priceRef !== null} price={price} chosen={plan === "individual"} />;
}

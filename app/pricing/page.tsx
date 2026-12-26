import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Pricing from "@/components/billing/Pricing";
import { membershipEnabled, priceForTier } from "@/lib/billing/config";

export const metadata: Metadata = { title: "Pricing" };

/** Public: read before an account exists. It reads the configuration only, never an account or a table. */
export default async function PricingPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!membershipEnabled()) notFound();
  const { plan } = await searchParams;
  return <Pricing available={priceForTier("individual") !== null} chosen={plan === "individual"} />;
}

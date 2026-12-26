import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import Pricing from "@/components/billing/Pricing";
import { membershipEnabled, priceForTier } from "@/lib/billing/config";
import { afterResponse } from "@/lib/server/after-response";
import { planPrice } from "@/lib/server/billing/plan-price";
import { CAMPAIGN_PARAM, campaignRef, recordArrival } from "@/lib/server/business/attribution";
import { pageUserId } from "@/lib/server/page-user";

export const metadata: Metadata = { title: "Pricing" };

/** Public: read before an account exists. What it shows comes from the configuration and the price, never from an account. */
export default async function PricingPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!membershipEnabled()) notFound();
  const query = await searchParams;
  const arrival = { headers: new Headers(await headers()), campaign: query[CAMPAIGN_PARAM] };
  afterResponse(async () => {
    const userId = await pageUserId(arrival.headers);
    if (userId !== undefined) await recordArrival({ ...arrival, userId });
  });
  // What has to survive the way through sign-in.
  const back = new URLSearchParams({ plan: "individual" });
  const campaign = campaignRef(arrival.campaign);
  if (campaign !== null) back.set(CAMPAIGN_PARAM, campaign);
  const priceRef = priceForTier("individual");
  const price = priceRef === null ? null : await planPrice(priceRef);
  return <Pricing available={priceRef !== null} price={price} chosen={query.plan === "individual"} back={`?${back}`} />;
}

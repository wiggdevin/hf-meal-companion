import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import Pricing from "@/components/billing/Pricing";
import { membershipEnabled, priceForTier } from "@/lib/billing/config";
import { afterResponse } from "@/lib/server/after-response";
import { planPrice } from "@/lib/server/billing/plan-price";
import { CAMPAIGN_PARAM, campaignRef, recordArrival } from "@/lib/server/business/attribution";
import { PARTNER_PARAM, partnerTerms, recordReferral } from "@/lib/server/business/referrals";
import { pageUserId } from "@/lib/server/page-user";

export const metadata: Metadata = { title: "Pricing" };

/** Only a partner with terms today, so that no other text of the link reaches the way through sign-in. */
const knownPartner = (value: unknown) => partnerTerms(value, process.env, Date.now())?.partnerRef ?? null;

/** Public: read before an account exists. What it shows comes from the configuration and the price, never from an account. */
export default async function PricingPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!membershipEnabled()) notFound();
  const query = await searchParams;
  const partner = query[PARTNER_PARAM];
  const arrival = { headers: new Headers(await headers()), campaign: query[CAMPAIGN_PARAM] };
  afterResponse(async () => {
    const userId = await pageUserId(arrival.headers);
    if (userId !== undefined) await Promise.all([recordArrival({ ...arrival, userId }), recordReferral({ partner, userId })]);
  });
  // What has to survive the way through sign-in.
  const back = new URLSearchParams({ plan: "individual" });
  const campaign = campaignRef(arrival.campaign);
  if (campaign !== null) back.set(CAMPAIGN_PARAM, campaign);
  const known = knownPartner(partner);
  if (known !== null) back.set(PARTNER_PARAM, known);
  const priceRef = priceForTier("individual");
  const price = priceRef === null ? null : await planPrice(priceRef);
  return <Pricing available={priceRef !== null} price={price} chosen={query.plan === "individual"} back={`?${back}`} />;
}

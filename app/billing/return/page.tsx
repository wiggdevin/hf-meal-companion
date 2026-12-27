import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { BillingPage, BODY, Section } from "@/components/billing/BillingPage";
import LinkButton from "@/components/billing/LinkButton";
import ReturnWatch, { type ReturnView } from "@/components/billing/ReturnWatch";
import { membershipEnabled } from "@/lib/billing/config";

export const metadata: Metadata = { title: "Your membership" };
// The switch is read for each request, not when the app is built.
export const dynamic = "force-dynamic";

const view = (title: string, body: string, ...links: ReactNode[]) =>
  <Section title={title}><p className={BODY}>{body}</p>{links}</Section>;
const report = <LinkButton key="report" primary href="/reports/advanced">Open your advanced report</LinkButton>;
const settings = <LinkButton key="settings" href="/settings">Open Settings</LinkButton>;
const again = <LinkButton key="again" primary reload href="/billing/return">Check again</LinkButton>;
const plans = <LinkButton key="plans" href="/pricing">See the plans</LinkButton>;
const NOT_TWICE = "If you have just paid, wait a few minutes and check once more before you pay a second time.";

const VIEWS: Record<ReturnView, ReactNode> = {
  waiting: view("Waiting for confirmation",
    "We are waiting for the payment service to confirm your payment. This page updates by itself, usually within a few minutes."),
  still: view("Still waiting for confirmation",
    "The confirmation has not arrived yet. If you paid, you can close this page: your membership turns on by itself, so don't pay "
    + "a second time. If you did not finish paying, you can go back to the plans.", again, plans),
  active: view("Your membership is on", "It is confirmed and renews by itself.", report, settings),
  ending: view("Your membership is on", "It is confirmed. It ends on the date below and does not renew.", report, settings),
  grace: view("Your last payment did not go through", "Your membership stays on for now. Update how you pay to keep it.", settings, report),
  suspended: view("Your membership is paused",
    "A payment failed, was refunded in full or is disputed in full. The free part of the app works as before.", again, settings),
  expired: view("Your membership has ended", NOT_TWICE, again, plans),
  free: view("No payment to confirm", `This account has no membership and no open payment. ${NOT_TWICE}`, again, plans),
  signedOut: view("Sign in to see your membership", "Use the account you paid with. If your payment went through, it is not lost.",
    <LinkButton key="in" primary reload href="/sign-in?next=%2Fbilling%2Freturn">Sign in</LinkButton>),
  off: view("Membership is not available right now", "Nothing about your account has changed.", again),
  failed: view("We could not check your membership",
    "Check your connection and try again. If your payment went through, it is not lost, so don't pay a second time.", again),
};

/**
 * Where the payment page sends people back to. The address proves nothing, so nothing in it is read. This page holds no
 * data of the account either, because the service worker keeps a copy of every page: `ReturnWatch` asks for it.
 */
export default function BillingReturnPage() {
  if (!membershipEnabled()) notFound();
  return <BillingPage title="Your membership"><ReturnWatch views={VIEWS} /></BillingPage>;
}

"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { sessionUserId, signedOutHref } from "@/components/AuthGate";
import { Kit, Wordmark } from "@/components/jados/Kit";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import PageTitle from "@/components/ui/PageTitle";
import { featuresFor } from "@/lib/billing/catalog";
import type { PaidFeature } from "@/lib/billing/contracts";
import { APP_NAME } from "@/lib/brand";
import { jsonInit } from "@/lib/client-http";
import { AccountChanged, accountFetch, accountJson, bindAccount, currentAccountOrNull, unbindAccount } from "@/lib/device/account";
import { documentAccountId } from "@/lib/device/boot";
import { browserClient } from "@/lib/supabase/client";

const TIER = "individual";
const FEATURE_TEXT: Record<PaidFeature, string> = {
  advanced_reports: "Advanced reports",
  adaptive_coaching: "Adaptive coaching",
  price_optimization: "Price optimization",
  shared_planning: "Shared planning",
};
const FREE_ITEMS = ["A meal plan for every day", "Food, water and weight logging", "Recipes and shopping lists", "Training and the coach"];

const TRY_AGAIN = "Checkout could not be opened. You have not been charged. Try again in a moment.";
const FAILURE_TEXT: Record<string, string> = {
  already_member: "This account already has a membership, or a payment that is still being confirmed.",
  invalid_request: "That checkout can no longer be used. Try again to start a new one.",
  not_available: "This plan cannot be bought right now.",
  rate_limited: "Too many tries. Wait a few minutes, then try again.",
};

type Outcome = { kind: "pay"; url: string } | { kind: "sign-in" } | { kind: "failed"; code: string };

/** This page is public, so the app may have bound no account. Then the live sign-in is bound for this one call. */
async function asAccount<T>(userId: string, work: (h: ReturnType<typeof bindAccount>) => Promise<T>): Promise<T> {
  const bound = currentAccountOrNull();
  if (bound !== null && bound.userId !== userId) throw new AccountChanged();
  try { return await work(bound ?? bindAccount(userId)); }
  // Not when the app has taken the account over in the meantime.
  finally { if (bound === null && documentAccountId() === null) unbindAccount(); }
}

async function startCheckout(requestKey: string): Promise<Outcome> {
  try {
    const { data, error } = await browserClient().auth.getSession();
    const userId = sessionUserId(data.session);
    if (userId === null) return isAuthRetryableFetchError(error) ? { kind: "failed", code: "offline" } : { kind: "sign-in" };
    // The server can wait several seconds for another request that is opening the same checkout.
    return await asAccount(userId, async (h): Promise<Outcome> => {
      const res = await accountFetch(h, "/api/billing/checkout",
        jsonInit("POST", { tier: TIER, requestKey }, { cache: "no-store", credentials: "same-origin" }), { budget: "propose" });
      if (res.status === 401) return { kind: "sign-in" };
      const answer = await accountJson<{ url?: unknown; error?: unknown } | null>(h, res);
      if (res.ok && typeof answer?.url === "string" && answer.url.startsWith("https://")) return { kind: "pay", url: answer.url };
      return { kind: "failed", code: typeof answer?.error === "string" ? answer.error : "failed" };
    });
  } catch {
    return { kind: "failed", code: "offline" };
  }
}

const Items = ({ items }: { items: readonly string[] }) => (
  <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-body font-normal text-charcoal">
    {items.map((item) => <li key={item}>{item}</li>)}
  </ul>
);
const LINK = "tap inline-flex min-h-11 min-w-11 items-center justify-center px-2 text-caption font-medium text-link underline underline-offset-2";

/**
 * `available`: the server can sell the plan. `price`: what it costs, when that could be read. `chosen`: the visitor chose it before signing in.
 * `back`: the query that brings somebody back here from sign-in.
 */
export default function Pricing({ available, price, chosen, back }: { available: boolean; price: string | null; chosen: boolean; back: string }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** One key for each purchase: a repeat after a lost answer must not open a second checkout. */
  const requestKey = useRef<string | null>(null);

  // The browser can bring this page back as it was left, with the button still waiting.
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, []);

  async function buy(): Promise<void> {
    setBusy(true); setFailure(null);
    requestKey.current ??= crypto.randomUUID();
    const outcome = await startCheckout(requestKey.current);
    if (outcome.kind === "pay") { window.location.assign(outcome.url); return; }
    if (outcome.kind === "sign-in") { window.location.assign(signedOutHref("/pricing", back)); return; }
    if (outcome.code === "invalid_request") requestKey.current = null;
    setFailure(FAILURE_TEXT[outcome.code] ?? TRY_AGAIN);
    setBusy(false);
  }

  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-10 md:max-w-3xl">
    <div className="px-1"><Kit><Wordmark /></Kit></div>
    <PageTitle eyebrow={APP_NAME} title="Pricing" />
    <p className="m-0 px-1 text-body font-normal text-charcoal">Use {APP_NAME} for free, or add a membership for more.</p>
    <div className="grid items-start gap-4 md:grid-cols-2">
      <CardFrame as="section" size="lg" title="Free" meta="No payment needed">
        <Items items={FREE_ITEMS} />
      </CardFrame>
      <CardFrame as="section" size="lg" title="Individual" meta="A membership for one person">
        {available && price && <p className="m-0 font-display text-title text-charcoal">{price}</p>}
        <Items items={["Everything in Free", ...featuresFor(TIER).map((feature) => FEATURE_TEXT[feature])]} />
        {available ? <div className="flex flex-col gap-3">
          {chosen && <p className="m-0 text-body font-medium text-charcoal">You chose Individual. Continue when you are ready.</p>}
          <Button variant="primary" size="lg" block status={busy ? "pending" : "idle"} onClick={() => void buy()}>
            {chosen ? "Continue to payment" : "Choose Individual"}
          </Button>
          <p className="m-0 text-caption font-normal text-muted">
            {price ? "It renews until you cancel." : "The payment page shows the price and how often it renews before you pay."}
            {!chosen && " Without an account you create one first, then come back here."}
          </p>
          {failure && <p role="alert" className="m-0 text-caption text-alert">{failure}</p>}
        </div> : <p className="m-0 text-body font-medium text-charcoal">This plan cannot be bought yet.</p>}
      </CardFrame>
    </div>
    <nav aria-label="More information" className="flex flex-wrap items-center justify-center gap-2">
      <Link href="/refunds" className={LINK}>Refunds</Link>
      <Link href="/privacy" className={LINK}>Privacy</Link>
      <Link href="/" className={LINK}>Go to {APP_NAME}</Link>
    </nav>
  </main>;
}

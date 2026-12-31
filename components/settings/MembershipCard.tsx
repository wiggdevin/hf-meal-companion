"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Button, { buttonClasses } from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import type { Membership, Tier } from "@/lib/billing/contracts";
import { accountFetch, accountHandle, accountJson, onAccountGone } from "@/lib/device/account";
import Card from "./Card";
import RefundRequest from "./RefundRequest";
import SettingsSection from "./Section";
import { CAPTION, CARD_TITLE } from "./settings-styles";

const PLAN_NAME: Record<Tier, string> = { free: "Free plan", individual: "Individual membership", household: "Household membership" };
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** Says only what the state proves: "active" can be a trial, and "suspended" has several causes. */
export function membershipLine({ status, effectiveUntil, cancelAtPeriodEnd }: Membership): string {
  const day = effectiveUntil === null ? null : DAY.format(new Date(effectiveUntil));
  switch (status) {
    case "free": return "You have no paid membership.";
    case "pending": return "Your checkout is not finished, or your payment is still being confirmed.";
    case "active":
      if (cancelAtPeriodEnd) return day ? `Cancelled. You keep it until ${day}, and it does not renew.` : "Cancelled. It does not renew.";
      return day ? `Active until ${day}. It renews by itself.` : "Your membership is active.";
    case "grace":
      if (cancelAtPeriodEnd) return `Your last payment failed, and your membership is cancelled. It ends${day ? ` by ${day}` : " soon"}.`;
      return `Your last payment failed. Update your card${day ? ` by ${day}` : ""} to keep your membership.`;
    case "suspended": return "Your membership is paused and gives no access now. Check it under billing.";
    case "expired": return day ? `Your membership ended on ${day}.` : "Your membership has ended.";
  }
}

/** Null: the server has no membership to show (switched off), or the session ended. Throws when no answer came. */
async function readOwn(): Promise<Membership | "failed" | null> {
  const account = accountHandle();
  const res = await accountFetch(account, "/api/billing/membership", { cache: "no-store" }, { budget: "prefs" });
  if (res.ok) return accountJson<Membership>(account, res);
  return res.status >= 500 || res.status === 429 ? "failed" : null;
}

async function openBilling(): Promise<void> {
  const account = accountHandle();
  // The server waits up to 17 seconds for the provider, so this has to be longer.
  const res = await accountFetch(account, "/api/billing/portal", { method: "POST", cache: "no-store" }, { budget: "upload" });
  if (!res.ok) throw new Error("portal");
  window.location.assign((await accountJson<{ url: string }>(account, res)).url);
}

export default function MembershipCard() {
  const [membership, setMembership] = useState<Membership | "failed" | null>(null), [reads, setReads] = useState(0);
  const [opening, setOpening] = useState(false), [openFailed, setOpenFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null), retried = useRef(false);
  useEffect(() => {
    let live = true;
    // Without an answer the card stays as it was: hidden at first, and "Try again" does not vanish.
    void readOwn().then((next) => { if (live) setMembership(next); }, () => {});
    const offGone = onAccountGone(() => { live = false; setMembership(null); });
    // Back from the billing page the browser can show this page as it was left: read again and free the button.
    const back = (e: PageTransitionEvent) => { if (e.persisted) { setOpening(false); setReads((n) => n + 1); } };
    window.addEventListener("pageshow", back);
    return () => { live = false; offGone(); window.removeEventListener("pageshow", back); };
  }, [reads]);
  // "Try again" is gone once the read worked, so the focus moves to what came in its place.
  useEffect(() => {
    if (!retried.current || membership === null || membership === "failed") return;
    retried.current = false; heading.current?.focus();
  }, [membership]);
  if (membership === null) return null;
  if (membership === "failed") return <SettingsSection title="Membership"><Card>
    <Notice tone="error" title="Could not load your membership." action={{ label: "Try again", onClick: () => { retried.current = true; setReads((n) => n + 1); } }} />
  </Card></SettingsSection>;

  const manage = async () => {
    setOpening(true); setOpenFailed(false);
    // On success the button stays busy, because the browser is leaving this page.
    try { await openBilling(); } catch { setOpening(false); setOpenFailed(true); }
  };
  // Every stored subscription has a revision, also an ended one, whose receipts must stay within reach.
  const hasBilling = membership.revision > 0;
  // "pending" with a paid tier is a subscription that waits for its first payment: checkout would refuse a second one.
  const canBuy = membership.status === "free" || membership.status === "expired" || (membership.status === "pending" && membership.tier === "free");
  // Only then the server can offer the first payment back, so nobody else is asked about.
  const ending = membership.cancelAtPeriodEnd || membership.status === "expired" || membership.status === "suspended";
  return <SettingsSection title="Membership"><Card>
    <div className="flex flex-col gap-1"><h3 ref={heading} tabIndex={-1} className={`m-0 outline-none ${CARD_TITLE}`}>{PLAN_NAME[membership.tier]}</h3>
      <p className={`m-0 ${CAPTION}`}>{membershipLine(membership)}</p></div>
    {membership.features.includes("advanced_reports") && <Link href="/reports/advanced" className={buttonClasses({ block: true })}>Open your four-week report</Link>}
    {canBuy && <Link href="/pricing" className={buttonClasses({ block: true })}>See plans</Link>}
    {hasBilling && <>
      <Button block status={opening ? "pending" : "idle"} onClick={() => { void manage(); }}>Manage billing</Button>
      <p className={`m-0 ${CAPTION}`}>Change your card, get receipts or cancel on our payment provider’s page. Changes can take a few minutes to show here.</p>
    </>}
    {openFailed && <Notice tone="error" title="Could not open billing. Try again." />}
    {hasBilling && ending && <RefundRequest key={membership.revision} />}
  </Card></SettingsSection>;
}

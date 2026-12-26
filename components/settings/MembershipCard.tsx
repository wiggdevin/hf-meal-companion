"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import Button, { buttonClasses } from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import type { Membership, Tier } from "@/lib/billing/contracts";
import { accountFetch, accountHandle, accountJson, onAccountGone } from "@/lib/device/account";
import Card from "./Card";
import SettingsSection from "./Section";
import { CAPTION, CARD_TITLE } from "./settings-styles";

const PLAN_NAME: Record<Tier, string> = { free: "Free plan", individual: "Individual membership", household: "Household membership" };
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** What the stored state means for the person. Never says "paid" for a checkout that is only open. */
export function membershipLine({ status, effectiveUntil, cancelAtPeriodEnd }: Membership): string {
  const day = effectiveUntil === null ? null : DAY.format(new Date(effectiveUntil));
  switch (status) {
    case "free": return "You have no paid membership.";
    case "pending": return "Your checkout is not finished, or your payment is still being confirmed.";
    case "active":
      if (cancelAtPeriodEnd) return day ? `Cancelled. You keep it until ${day}, and it does not renew.` : "Cancelled. It does not renew.";
      return day ? `Paid until ${day}. It renews by itself.` : "Your membership is active.";
    case "grace":
      if (cancelAtPeriodEnd) return `Your last payment failed, and your membership is cancelled. It ends${day ? ` by ${day}` : " soon"}.`;
      return `Your last payment failed. Update your card${day ? ` by ${day}` : ""} to keep your membership.`;
    case "suspended": return "Your membership is paused, because there is no valid payment for it. Check it under billing.";
    case "expired": return day ? `Your membership ended on ${day}.` : "Your membership has ended.";
  }
}

/** Null: the server has no membership to show (switched off), or the phone is offline or signed out. */
async function readOwn(): Promise<Membership | "failed" | null> {
  const account = accountHandle();
  const res = await accountFetch(account, "/api/billing/membership", { cache: "no-store" });
  if (res.ok) return accountJson<Membership>(account, res);
  return res.status >= 500 || res.status === 429 ? "failed" : null;
}

async function openBilling(): Promise<void> {
  const account = accountHandle();
  const res = await accountFetch(account, "/api/billing/portal", { method: "POST", cache: "no-store" });
  if (!res.ok) throw new Error("portal");
  window.location.assign((await accountJson<{ url: string }>(account, res)).url);
}

export default function MembershipCard() {
  const [membership, setMembership] = useState<Membership | "failed" | null>(null), [reads, setReads] = useState(0);
  const [opening, setOpening] = useState(false), [openFailed, setOpenFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void readOwn().catch(() => null).then((next) => { if (live) setMembership(next); });
    const offGone = onAccountGone(() => { live = false; setMembership(null); });
    // Back from the billing page the browser can show this page as it was left: read again and free the button.
    const back = (e: PageTransitionEvent) => { if (e.persisted) { setOpening(false); setReads((n) => n + 1); } };
    window.addEventListener("pageshow", back);
    return () => { live = false; offGone(); window.removeEventListener("pageshow", back); };
  }, [reads]);
  if (membership === null) return null;
  if (membership === "failed") return <SettingsSection title="Membership"><Card>
    <Notice tone="error" title="Could not load your membership." action={{ label: "Try again", onClick: () => setReads((n) => n + 1) }} />
  </Card></SettingsSection>;

  const manage = async () => {
    setOpening(true); setOpenFailed(false);
    // On success the button stays busy, because the browser is leaving this page.
    try { await openBilling(); } catch { setOpening(false); setOpenFailed(true); }
  };
  // Every stored subscription has a revision, also an ended one, whose receipts must stay within reach.
  const hasBilling = membership.revision > 0;
  const canBuy = membership.status === "free" || membership.status === "pending" || membership.status === "expired";
  return <SettingsSection title="Membership"><Card>
    <div className="flex flex-col gap-1"><h3 className={`m-0 ${CARD_TITLE}`}>{PLAN_NAME[membership.tier]}</h3>
      <p className={`m-0 ${CAPTION}`}>{membershipLine(membership)}</p></div>
    {canBuy && <Link href="/pricing" className={buttonClasses({ block: true })}>See plans</Link>}
    {hasBilling && <>
      <Button block status={opening ? "pending" : "idle"} onClick={() => { void manage(); }}>Manage billing</Button>
      <p className={`m-0 ${CAPTION}`}>Change your card, get receipts or cancel on our payment provider’s page. Changes can take a few minutes to show here.</p>
    </>}
    {openFailed && <Notice tone="error" title="Could not open billing. Try again." />}
  </Card></SettingsSection>;
}

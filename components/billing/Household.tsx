"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Card from "@/components/settings/Card";
import SettingsSection from "@/components/settings/Section";
import { CAPTION, CARD_TITLE } from "@/components/settings/settings-styles";
import Button, { buttonClasses } from "@/components/ui/Button";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { accountFetch, accountHandle, accountJson, onAccountGone } from "@/lib/device/account";
import type { HouseholdView } from "@/lib/server/household/entitlements";

const PATH = "/api/billing/household", UNREACHED = "That did not work. Check your connection and try again.";
type Change = { action: "buy"; requestKey: string } | { action: "invite"; email: string } | { action: "accept"; code: string }
  | { action: "leave" } | { action: "remove"; memberId: string } | { action: "withdraw"; invitationId: string };
type Answer = { url?: string; household?: HouseholdView; code?: string; error?: string; message?: string };
type Question = { title: string; text: string; label: string; change: Change };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

/** Null: nothing to show (switched off), or the session ended. Throws when no answer came. */
async function read(): Promise<HouseholdView | "failed" | null> {
  const account = accountHandle();
  const res = await accountFetch(account, PATH, { cache: "no-store" }, { budget: "prefs" });
  if (res.ok) return accountJson<HouseholdView>(account, res);
  return res.status >= 500 || res.status === 429 ? "failed" : null;
}
async function postChange(change: Change): Promise<Answer> {
  const account = accountHandle();
  // Buying waits for the payment provider, so this has the longer limit.
  const res = await accountFetch(account, PATH, { method: "POST", cache: "no-store", body: JSON.stringify(change),
    headers: { "content-type": "application/json" } }, { budget: "upload" });
  const answer = await accountJson<Answer>(account, res);
  return res.ok ? answer : { error: answer.error ?? "failed", message: res.status < 500 ? answer.message : undefined };
}

/** The household plan: buying it, its seats, and joining one. Not there at all while the server has it switched off. */
export default function Household() {
  const [view, setView] = useState<HouseholdView | "failed" | null>(null), [reads, setReads] = useState(0);
  const [busy, setBusy] = useState<Change["action"] | null>(null), [failure, setFailure] = useState<string | null>(null);
  const [text, setText] = useState(""), [code, setCode] = useState<string | null>(null), [asked, ask] = useState<Question | null>(null);
  /** One key for each purchase: a repeat after a lost answer must not open a second checkout. */
  const requestKey = useRef<string | null>(null), heading = useRef<HTMLHeadingElement>(null), refocus = useRef(false);
  useEffect(() => {
    let live = true;
    void read().then((next) => { if (live) setView(next); }, () => {});
    const offGone = onAccountGone(() => { live = false; setView(null); setCode(null); });
    // Back from the payment page the browser can show this page as it was left.
    const back = (e: PageTransitionEvent) => { if (e.persisted) { setBusy(null); setReads((n) => n + 1); } };
    window.addEventListener("pageshow", back);
    return () => { live = false; offGone(); window.removeEventListener("pageshow", back); };
  }, [reads]);
  // The pressed button can be gone after a change, so the focus moves to the heading.
  useEffect(() => { if (refocus.current && view && view !== "failed") { refocus.current = false; heading.current?.focus(); } }, [view]);
  if (view === null) return null;
  if (view === "failed") return <SettingsSection title="Household"><Card>
    <Notice tone="error" title="Could not load your household." action={{ label: "Try again", onClick: () => { refocus.current = true; setReads((n) => n + 1); } }} />
  </Card></SettingsSection>;

  const change = async (next: Change) => {
    setBusy(next.action); setFailure(null); setCode(null);
    const answer = await postChange(next).catch((): Answer => ({ error: "offline" }));
    // The button stays busy, because the browser is leaving this page.
    if (answer.url) { window.location.assign(answer.url); return; }
    setBusy(null); ask(null);
    if (answer.household) { refocus.current = true; setText(""); setCode(answer.code ?? null); setView(answer.household); return; }
    if (answer.error === "invalid_request") requestKey.current = null;
    setFailure(answer.message ?? UNREACHED);
  };
  const row = (id: string, name: string, note: string, label: string, onClick: () => void) =>
    <li key={id} className="flex items-center justify-between gap-3">
      <span className="flex min-w-0 flex-col"><span className="break-words text-body text-charcoal">{name}</span><span className={CAPTION}>{note}</span></span>
      <Button size="sm" className="shrink-0" disabled={busy !== null} aria-label={`${label}: ${name}, ${note}`} onClick={onClick}>{label}</Button></li>;
  const buy = view.role !== "member" && view.offer && <>
    <p className={`m-0 ${CAPTION}`}>{view.price ? `${view.price}. It renews until you cancel.` : "The payment page shows the price and how often it renews before you pay."}</p>
    <Button block variant="primary" disabled={busy !== null} status={busy === "buy" ? "pending" : "idle"}
      onClick={() => { void change({ action: "buy", requestKey: requestKey.current ??= crypto.randomUUID() }); }}>Buy the household plan</Button></>;
  const PAUSED = "The household plan is not running, so its seats give no access now.";
  const title = view.role === "none" ? "Household plan" : view.role === "member" ? "You have a seat in a household" : "Your household plan";

  return <SettingsSection title="Household"><Card>
    <div className="flex flex-col gap-1"><h3 ref={heading} tabIndex={-1} className={`m-0 outline-none ${CARD_TITLE}`}>{title}</h3>
      <p className={`m-0 ${CAPTION}`}>{view.role === "none" ? "One membership for the people you live with. Everybody keeps their own account, and nobody sees another person’s data."
        : !view.active ? PAUSED : view.role === "member" ? "The paid features are open for you. The person who pays sees that you have a seat, and nothing you do."
        : `${view.seats.used} of ${view.seats.total} seats used, yours and open invitations included.`}</p></div>
    {buy}
    {view.role === "none" && <>
      {view.otherPlan && <p className={`m-0 ${CAPTION}`}>You can buy this plan once your current membership has ended.</p>}
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void change({ action: "accept", code: text }); }}>
        <Field id="household-code" label="Invitation code" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={100} value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" block disabled={busy !== null || !text.trim()} status={busy === "accept" ? "pending" : "idle"}>Join a household</Button>
      </form></>}
    {view.role === "payer" && <>
      {view.members.length + view.invitations.length > 0 && <ul aria-label="Seats" className="m-0 flex list-none flex-col gap-3 p-0">
        {view.members.map((m) => row(m.id, m.name ?? "Member", `Joined ${day(m.joinedAt)}`, "Remove", () => ask({ title: "Remove this person?", label: "Remove",
          text: "Their seat and its access end now. Open invitations are withdrawn too.", change: { action: "remove", memberId: m.id } })))}
        {view.invitations.map((i) => row(i.id, "Open invitation", `Until ${day(i.expiresAt)}`, "Withdraw", () => ask({ title: "Withdraw this invitation?", label: "Withdraw",
          text: "Its code stops working now, and the seat is free again.", change: { action: "withdraw", invitationId: i.id } })))}
      </ul>}
      {view.active && view.seats.used < view.seats.total && <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void change({ action: "invite", email: text }); }}>
        <Field id="household-email" type="email" label="Their email address" autoComplete="off" maxLength={254} value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" block disabled={busy !== null || !text.trim()} status={busy === "invite" ? "pending" : "idle"}>Make an invitation</Button>
      </form>}
      {code && <Field id="household-new-code" label="Invitation code" readOnly value={code} onFocus={(e) => e.target.select()}
        hint="Copy it now and pass it on yourself: we do not send it or show it again. It works once, within seven days, for the account with that address." />}
    </>}
    {view.role === "member" && view.active && <Link href="/reports/advanced" className={buttonClasses({ block: true })}>Open your four-week report</Link>}
    {view.role === "member" && view.ownPlan && <p className={`m-0 ${CAPTION}`}>You also pay for a household plan of your own. To give out its seats, leave this household first.</p>}
    {view.role === "member" && <Button block disabled={busy !== null} onClick={() => ask({ title: "Leave this household?", label: "Leave",
      text: "The access from this seat ends now. A membership of your own stays.", change: { action: "leave" } })}>Leave the household</Button>}
    {view.role === "payer" && view.members.length + view.invitations.length > 0 && <Button block variant="tertiary" disabled={busy !== null} onClick={() => ask({ title: "Close this household?", label: "Close",
      text: "Every seat and its access end now. This does not cancel your payments: do that under billing.", change: { action: "leave" } })}>Close the household</Button>}
    {failure && <Notice tone="error" title={failure} />}
    {asked && <ConfirmSheet title={asked.title} confirmLabel={asked.label} destructive busy={busy !== null}
      onCancel={() => ask(null)} onConfirm={() => { void change(asked.change); }}>{asked.text}</ConfirmSheet>}
  </Card></SettingsSection>;
}

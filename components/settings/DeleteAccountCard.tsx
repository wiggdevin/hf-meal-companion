"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import { SignInCodeForm } from "@/components/SignInCodeForm";
import { verifyOtpCode } from "@/app/sign-in/otp";
import { readAccountDeletionEnabled, readRunningMembership, requestAccountDeletion, type AccountDeleteOutcome } from "@/lib/account-delete-client";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { eraseDeletedAccountHere } from "@/lib/device/erase";
import { downloadExport } from "@/lib/export-client";
import { signInAuth } from "@/lib/sign-in-client";
import { browserClient } from "@/lib/supabase/client";
import { DELETED_ITEMS } from "./deleted-items";
import OnPage from "./OnPage";
import { CAPTION } from "./settings-styles";

const CONFIRM_WORD = "DELETE";
const FAILURE: Partial<Record<AccountDeleteOutcome, string>> = {
  failed: "Your account was not deleted. Check your connection and try again.",
  rate_limited: "Too many tries. Wait a few minutes, then try again.",
  not_enabled: "Account deletion is not available right now.",
  signed_out: "Your session ended. Sign in again, then delete your account.",
};

export default function DeleteAccountCard() {
  const [account] = useState(currentAccountOrNull), [enabled, setEnabled] = useState(false);
  const [stage, setStage] = useState<"idle" | "explain" | "confirm" | "deleting" | "reauth" | "leaving">("idle");
  const [typed, setTyped] = useState(""), [error, setError] = useState<string | null>(null), [email, setEmail] = useState("");
  /** False with memberships switched off: then nothing about them is read or shown. */
  const [membership, setMembership] = useState(false), [running, setRunning] = useState<boolean | "unknown">("unknown");
  const [dlFailed, setDlFailed] = useState(false), dl = useButtonStatus();
  useEffect(() => {
    if (!account) return;
    let live = true;
    void readAccountDeletionEnabled(account).then((on) => {
      if (live) { setEnabled(on.enabled); setMembership(on.membership); }
    }, () => {});
    return () => { live = false; };
  }, [account]);
  const explaining = stage === "explain";
  useEffect(() => {
    if (!account || !membership || !explaining) return;
    let live = true;
    void readRunningMembership(account).then((now) => { if (live) setRunning(now); }, () => {});
    return () => { live = false; };
  }, [account, membership, explaining]);
  // The button and the form take each other's place, and focus goes with them. A later stage that drops it gives it to the title.
  const was = useRef(stage), start = useRef<HTMLButtonElement>(null), title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const before = was.current, active = document.activeElement; was.current = stage;
    if (before === stage || stage === "confirm") return;
    if (stage === "idle") start.current?.focus();
    else if (before === "idle" || !active || active === document.body || active.matches(":disabled")) title.current?.focus();
  }, [stage]);
  if (!enabled || !account) return null;

  const busy = stage === "deleting" || stage === "leaving";
  const cancel = () => { setStage("idle"); setTyped(""); setError(null); };
  const remove = async () => {
    if (!isCurrent(account)) { setError(FAILURE.failed!); setStage("explain"); return; }
    setStage("deleting"); setError(null);
    const out = await requestAccountDeletion(account);
    if (out === "deleted") { setStage("leaving"); void eraseDeletedAccountHere(browserClient().auth, account.userId); return; }
    if (out === "reauth_required") {
      const addr = (await browserClient().auth.getSession()).data.session?.user?.email ?? "";
      setEmail(addr);
      if (!addr) setError("Sign in again, then delete your account.");
      else if ((await signInAuth().signInWithOtp({ email: addr, create: false, next: "/settings" })).error) {
        setError("That code did not send. Try again in a minute.");
      }
      setStage("reauth"); return;
    }
    setError(FAILURE[out] ?? FAILURE.failed!); setStage("explain");
  };
  const download = () => {
    if (!isCurrent(account)) { setDlFailed(true); return; }
    setDlFailed(false);
    void dl.run(async () => { await downloadExport(account, "meals", "", ""); await downloadExport(account, "progress", "", ""); })
      .then((o) => { if (!o.ok) setDlFailed(true); });
  };
  return <section aria-label="Delete account" className="flex flex-col gap-3 py-3">
    {stage === "idle" ? <div className="flex items-center justify-between gap-3">
      <p className={`m-0 min-w-0 ${CAPTION}`}>Delete your account for good.</p>
      <Button ref={start} variant="secondary" size="sm" className="shrink-0" onClick={() => { setStage("explain"); setError(null); }}>Delete account</Button>
    </div> : <div className="flex flex-col gap-3">
      <h3 ref={title} tabIndex={-1} className="m-0 text-heading-sm text-charcoal outline-none">Delete account</h3>
      <p className="m-0 text-caption font-normal text-graphite">This deletes your account for good. It cannot be undone. We delete:</p>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-caption font-normal text-graphite">
        {DELETED_ITEMS.map((i) => <li key={i}>{i}</li>)}</ul>
      <p className="m-0 text-caption font-normal text-graphite">A few records stay, such as backup copies{membership && " and, if you ever paid, the records of your payments"}.{" "}
        <Link href="/privacy#delete" className="tap font-medium text-charcoal underline">Read what stays</Link></p>
      {membership && running !== false && <Notice tone="attention"
        title={running === true ? "Deleting your account ends your membership at once." : "If you pay for a membership, deleting your account ends it at once."}>
        It also stops further payments. Deleting does not pay anything back by itself.{" "}
        <Link href="/refunds" className="tap font-medium text-charcoal underline">Read about refunds</Link></Notice>}
      <div className="flex flex-col gap-2">
        <Button variant="tertiary" block status={dl.status} confirmLabel="Downloaded" onClick={download}>Download my data first</Button>
        {dlFailed && <Notice tone="error" title="Could not download. Try again." />}
      </div>
      {stage === "reauth" ? <div className="flex flex-col gap-3">
        <p role="status" className="m-0 text-caption font-normal text-graphite">
          To keep your account safe, confirm it is you. We sent a sign-in code{email ? ` to ${email}` : ""}. Enter it to delete your account.</p>
        <SignInCodeForm startOpen onVerify={async (code) => {
          const failed = await verifyOtpCode(signInAuth(), email, code); if (failed) return failed; void remove(); return null;
        }} />
        <Button type="button" variant="tertiary" block onClick={cancel}>Cancel</Button>
      </div> : <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (typed.trim() === CONFIRM_WORD) setStage("confirm"); }}>
        <Field id="delete-account-confirm" label={`Type ${CONFIRM_WORD} to confirm`} value={typed} autoComplete="off"
          autoCapitalize="characters" spellCheck={false} disabled={busy} onChange={(e) => setTyped(e.target.value)} />
        <Button type="submit" variant="danger" block disabled={typed.trim() !== CONFIRM_WORD || busy}
          status={stage === "deleting" ? "pending" : "idle"}>Delete account</Button>
        <Button type="button" variant="tertiary" block disabled={busy} onClick={cancel}>Cancel</Button>
      </form>}
      {error && <Notice tone="error" title={error} />}
      {stage === "leaving" && <p role="status" className="m-0 text-caption text-graphite">Account deleted. Signing out…</p>}
    </div>}
    {stage === "confirm" && <OnPage><ConfirmSheet title="Delete your account?" destructive confirmLabel="Delete forever"
      onConfirm={() => void remove()} onCancel={() => setStage("explain")}>
      Your account and everything on the list are deleted for good. This cannot be undone.{membership && " If you ever paid, we keep the records of your payments."}</ConfirmSheet></OnPage>}
  </section>;
}

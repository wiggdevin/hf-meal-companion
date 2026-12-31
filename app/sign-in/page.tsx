"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { withFragment } from "@/lib/return-fragment";
import { safePath } from "@/lib/supabase/client";
import { withoutInvite } from "@/lib/training/limits";
import { LIMITED_CODES, UNAVAILABLE_CODES, googleSignInUrl, signInAuth, type SignInError } from "@/lib/sign-in-client";
import { SignInCodeForm } from "@/components/SignInCodeForm";
import { PasswordSignInForm } from "@/components/PasswordSignInForm";
import { SIGN_IN_LIMITED, SIGN_IN_OFFLINE } from "@/app/sign-in/attempt-limit";
import { verifyOtpCode } from "@/app/sign-in/otp";
import { callbackErrorText } from "@/app/auth/callback/errors";
import { APP_TAGLINE } from "@/lib/brand";
import { useCapabilities } from "@/components/CapabilitiesProvider";
import Button from "@/components/ui/Button";
import { Splash } from "@/components/jados/FirstRun";

type Stage = "idle" | "sending" | "sent" | "error";
type Mode = "link" | "password" | "create";

const LINK = "tap inline-flex min-h-11 min-w-11 items-center justify-center px-2 text-link underline underline-offset-2";
const SEND_FAILED = "That did not send. Check the address and try again.";
const sendErrorMessage = (error: SignInError | null): string | null =>
  !error ? null : LIMITED_CODES.has(error.code) ? SIGN_IN_LIMITED : UNAVAILABLE_CODES.has(error.code) ? SIGN_IN_OFFLINE : SEND_FAILED;
const param = (key: string) => typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(key);
const currentNext = () => { const next = param("next"); return safePath(next && withFragment(next, window.location.hash)); };

export default function SignInPage() {
  const { membership } = useCapabilities();
  const [email, setEmail] = useState("");
  const [deleted, setDeleted] = useState(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<Mode>("link");
  const sendId = useRef(0);
  const creating = mode === "create";
  // The pressed button goes away with its view: put focus on the heading of the new one (the sent message focuses itself).
  const heading = useRef<HTMLHeadingElement>(null);
  /** Where the sign-in goes on to, while the address no longer says it. */
  const onward = useRef<string | null>(null);
  const goesTo = () => onward.current ?? currentNext();
  // The server draws this page without its address, so what the address says is added once the page is up.
  useEffect(() => {
    const failed = callbackErrorText(param("error"));
    /* eslint-disable react-hooks/set-state-in-effect -- reading it during the first render does not match the server's page */
    if (param("deleted") === "1") setDeleted(true);
    if (failed) { setStage("error"); setMessage(failed); }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);
  const view = stage === "sent" ? "sent" : mode;
  const shownView = useRef(view);
  useEffect(() => {
    if (shownView.current === view) return;
    shownView.current = view;
    if (view !== "sent") heading.current?.focus({ preventScroll: true });
  }, [view]);

  async function send(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const address = email.trim();
    if (!address) return;
    setStage("sending");
    const id = ++sendId.current, from = window.location.href;
    const { error } = await signInAuth().signInWithOtp({ email: address, create: creating, next: goesTo() });
    if (!error && window.location.href === from) tidyAddress(); // A slow answer leaves a later page alone.
    if (id !== sendId.current) return;
    const failure = sendErrorMessage(error);
    setStage(failure ? "error" : "sent");
    if (failure) setMessage(failure);
  }
  /** The email and Google's page take a coach's code along, and the address here does not keep it. Until the page is left, every
   *  way to sign in still has it: a second press, a second email, the code from the email or a password. */
  function tidyAddress(): void {
    const here = window.location.href, bare = withoutInvite(here);
    if (bare === here) return;
    onward.current = goesTo(); window.history.replaceState(window.history.state, "", bare);
    window.addEventListener("pagehide", () => { onward.current = null; }, { once: true });
  }
  function openGoogle(): void { const google = googleSignInUrl(goesTo()); tidyAddress(); window.location.assign(google); }
  const leaveSignIn = () => window.location.replace(goesTo());
  function switchMode(to: Mode): void { sendId.current += 1; setMode(to); setStage("idle"); setMessage(""); }
  async function verifyCode(code: string): Promise<string | null> {
    const error = await verifyOtpCode(signInAuth(), email, code);
    if (error) return error;
    leaveSignIn();
    return null;
  }

  return (
    <main className="sign-in-stage mx-auto w-full max-w-md flex min-h-dvh flex-col justify-center gap-6 px-4 py-8 text-charcoal">
      <div className="flex flex-col gap-3">
        <Splash compact />
        <p className="ground-muted mt-2 text-overline font-semibold uppercase tracking-[0.18em]">{APP_TAGLINE}</p>
        <h1 ref={heading} tabIndex={-1} className="ground m-0 flex outline-none flex-col text-display-md leading-[0.95] tracking-display-md">
          <span className="font-accent text-display-md font-normal leading-[1] tracking-normal">{creating ? "Create your" : "Welcome"}</span>{" "}
          <span className="font-display text-display-md">{creating ? "account." : "back."}</span>
        </h1>
        <p className="ground-muted text-caption font-normal">
          {creating ? "Enter your email. We send a link to finish setting up." : "Sign in once and stay signed in. Use the link in the email, or your password."}
        </p>
      </div>
      {deleted && <p role="status" className="ground-muted text-caption font-normal">Your account was deleted, and this phone is signed out.</p>}

      <div className="shell"><div className="surface flex flex-col gap-4 p-5">
        {stage !== "sent" && <>
          <Button type="button" variant="secondary" size="lg" block onClick={openGoogle}>Continue with Google</Button>
          <div className="flex items-center gap-3" aria-hidden="true">
            <span className="h-0 flex-1 border-t border-hairline" /><span className="text-tiny text-graphite">or</span><span className="h-0 flex-1 border-t border-hairline" />
          </div>
        </>}
        {stage === "sent" ? <>
          <SentMessage creating={creating} email={email.trim()} />
          <SignInCodeForm onVerify={verifyCode} />
          <Button variant="ghost" size="sm" className="self-center" onClick={() => setStage("idle")}>Back</Button>
        </> : mode === "password" ? (
          <PasswordSignInForm email={email} setEmail={setEmail} onSignedIn={leaveSignIn} onUseLink={() => switchMode("link")} />
        ) : <>
          <form onSubmit={send} className="flex flex-col gap-4">
            <label htmlFor="email" className="pl-1.5 text-tiny text-graphite">Email</label>
            <input id="email" type="email" inputMode="email" autoComplete="email" required
              aria-invalid={stage === "error" || undefined} aria-describedby={stage === "error" ? "sign-in-email-error" : undefined}
              value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com"
              className="well tap h-[52px] w-full rounded-[16px] bg-transparent px-4 text-body-sm font-normal text-charcoal outline-none placeholder:text-muted" />
            <Button type="submit" variant="primary" size="lg" block status={stage === "sending" ? "pending" : undefined}>
              {creating ? "Create account" : "Send me a sign-in link"}
            </Button>
            {stage === "error" && <p id="sign-in-email-error" role="alert" className="text-tiny text-alert">{message}</p>}
          </form>
          {creating ? (
            <Button variant="ghost" size="sm" className="self-center" onClick={() => switchMode("link")}>Already have an account? Sign in</Button>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => switchMode("password")}>Use a password instead</Button>
              <Button variant="ghost" size="sm" onClick={() => switchMode("create")}>New here? Create an account</Button>
            </div>
          )}
        </>}
      </div></div>

      <p className="ground-muted ts text-center text-tiny text-graphite">
        {creating ? "By creating an account you accept how this test version handles your data: " : "Other people see only what you share with them. How your data is handled: "}
        <Link href="/privacy" className={LINK}>Privacy</Link>
      </p>
      {membership && <nav aria-label="Membership" className="ground-muted ts -mt-4 flex justify-center text-tiny">
        <Link href="/pricing" className={LINK}>Prices</Link><Link href="/refunds" className={LINK}>Refunds</Link>
      </nav>}
    </main>
  );
}

function SentMessage({ creating, email }: { creating: boolean; email: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const address = <span className="break-all font-medium text-charcoal">{email}</span>;
  return (
    <p ref={ref} role="status" tabIndex={-1} className="text-body-sm font-normal text-graphite outline-none">
      {creating ? <>We sent an email to {address}. Open its link to finish, or use the code if it shows one.</>
        : <>If {address} has an account, we sent a sign-in link. Check your inbox.</>}
    </p>
  );
}

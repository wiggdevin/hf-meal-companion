"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { withFragment } from "@/lib/return-fragment";
import { safePath } from "@/lib/supabase/client";
import { LIMITED_CODES, UNAVAILABLE_CODES, googleSignInUrl, signInAuth, type SignInError } from "@/lib/sign-in-client";
import { SignInCodeForm } from "@/components/SignInCodeForm";
import { PasswordSignInForm } from "@/components/PasswordSignInForm";
import { verifyOtpCode } from "@/app/sign-in/otp";
import { callbackErrorText } from "@/app/auth/callback/errors";
import { APP_TAGLINE } from "@/lib/brand";
import Button from "@/components/ui/Button";
import { Splash } from "@/components/jados/FirstRun";

type Stage = "idle" | "sending" | "sent" | "error";
type Mode = "link" | "password" | "create";

const SEND_FAILED = "That did not send. Check the address and try again.";
// The app's IP limiter allows 10 sends per 10 minutes (lib/server/sign-in.ts), so "a minute" is too short.
const RATE_LIMITED = "Too many tries. Wait a few minutes, then try again.";
const UNAVAILABLE = "Could not reach the sign-in service. Check your connection and try again.";

/**
 * The message a failed send shows, or null when the screen should move on to "sent".
 *
 * The server (lib/server/sign-in.ts `otpFailure`) already hides whether an address has an account:
 * a sign-in to an unknown address answers like a real send, and every other sign-in failure is one
 * generic code. A limit says to wait: the app's IP limiter in both modes (it counts this device,
 * never an address), and Supabase's own limit only in create mode, where nothing is hidden. No
 * connection or a service outage judged nothing, so it never blames the address.
 */
function sendErrorMessage(error: SignInError | null): string | null {
  if (!error) return null;
  if (LIMITED_CODES.has(error.code)) return RATE_LIMITED;
  return UNAVAILABLE_CODES.has(error.code) ? UNAVAILABLE : SEND_FAILED;
}

/** The page to return to. Its `#section` arrives on this page's own address, not in `next`. */
function currentNext(): string {
  const next = new URLSearchParams(window.location.search).get("next");
  return safePath(next && withFragment(next, window.location.hash));
}

/**
 * app/auth/callback/route.ts sends the browser back here with ?error=<code> whenever the link
 * fails: exchange_failed is the documented normal case on iOS Safari vs. the installed PWA and on
 * any reused/expired link. Read it once on load so nobody is left on a blank card with no hint the
 * link failed. Every code the route sends has its line in app/auth/callback/errors.ts.
 */
function callbackErrorMessage(): string {
  if (typeof window === "undefined") return "";
  return callbackErrorText(new URLSearchParams(window.location.search).get("error"));
}

/** `?deleted=1`: the phone lands here after the account was deleted (lib/device/erase.ts). */
function accountDeleted(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("deleted") === "1";
}

function DeletedNotice() {
  const [deleted] = useState(accountDeleted);
  if (!deleted) return null;
  return (
    <p role="status" className="ground-muted text-caption font-normal">
      Your account and its data were deleted, and this phone is signed out.
    </p>
  );
}

/**
 * Leaves /sign-in with a full document load once the session exists.
 *
 * What was observed: after a password grant the server accepted (POST /token
 * 200), `router.replace` did not leave /sign-in, and the button sat on
 * "Signing in…" because the form clears that stage only on error. Why the
 * client router never committed is not established — a cookie @supabase/ssr
 * had not finished writing, a cached RSC response, and the service worker are
 * all consistent with the logs, and it was not reproduced.
 *
 * A document load side-steps all three: the browser re-sends the whole cookie
 * jar and middleware.ts decides, instead of the client router. `replace`, not
 * `assign`, so /sign-in does not stay in history behind the signed-in app.
 */
function leaveSignIn(): void {
  window.location.replace(currentNext());
}

function continueWithGoogle(): void {
  window.location.assign(googleSignInUrl(currentNext()));
}

/**
 * One email field, one button, then "check your email" (spec "Client changes").
 * NeuForm shell/surface card on the paper ground (controller Ruling R1).
 * Split into small sub-components to keep SignInPage itself under the
 * 50-line function limit (00-contracts.md §8) while keeping the same markup.
 *
 * No name on the screen (PRD R1): the heading greets whoever is signing in.
 */
export default function SignInPage() {
  const demo = process.env.NODE_ENV === "development" &&
    process.env.NEXT_PUBLIC_CRAFT_DEMO === "1" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === "http://127.0.0.1:57321";
  if (!demo) return <AccountSignIn />;
  return (
    <main className="sign-in-stage mx-auto w-full max-w-md flex min-h-dvh flex-col justify-center gap-7 px-5 py-8 text-charcoal">
      <Splash compact />
      <h1 className="ground text-display-md">Local preview</h1>
      <form className="shell" method="get" action="/api/dev/sign-in">
        <div className="surface flex flex-col gap-3.5 p-6">
          <p className="ground-muted text-caption">
            These are shared demo accounts. Google and email sign-in are off here.
            Use sample data only. The main account is @craft_owner.
          </p>
          <Button type="submit" variant="primary" size="lg" block>Open demo account</Button>
          <Button type="submit" name="actor" value="viewer" variant="secondary" block>Open @craft_viewer</Button>
          <Button type="submit" name="actor" value="outsider" variant="secondary" block>Open @craft_outside</Button>
          <Button type="submit" name="actor" value="history" variant="secondary" block>Open nutrition demo</Button>
        </div>
      </form>
    </main>
  );
}

function AccountSignIn() {
  const [email, setEmail] = useState("");
  const [callbackError] = useState<string>(callbackErrorMessage);
  const [stage, setStage] = useState<Stage>(callbackError ? "error" : "idle");
  const [message, setMessage] = useState(callbackError);
  const [mode, setMode] = useState<Mode>("link");
  // Bumped on every send and every mode switch, so a send still in flight when the mode changes
  // cannot land in the new mode and show its "sent" copy for an email that was never sent.
  const sendId = useRef(0);

  async function submitEmail(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const address = email.trim();
    if (address.length === 0) return;
    setStage("sending");
    const id = ++sendId.current;
    const next = currentNext();
    // Through the app's IP-limited route (W052). Sign in never creates an account, so a mistyped
    // address cannot mint one. Only the explicit "Create an account" mode does
    // (docs/decisions/2026-09-25-self-serve-signup.md, superseding Phase 9 §1.4 step 8 for that path only).
    const { error } = await signInAuth().signInWithOtp({ email: address, create: mode === "create", next });
    if (id !== sendId.current) return;
    const failure = sendErrorMessage(error);
    if (failure) {
      setStage("error");
      setMessage(failure);
      return;
    }
    setStage("sent");
  }

  function switchMode(to: Mode): void {
    sendId.current += 1;
    setMode(to);
    setStage("idle");
    setMessage("");
  }

  async function verifyCode(code: string): Promise<string | null> {
    const error = await verifyOtpCode(signInAuth(), email, code);
    if (error) return error;
    leaveSignIn();
    return null;
  }

  return (
    <main className="sign-in-stage mx-auto w-full max-w-md flex min-h-dvh flex-col justify-center gap-7 px-5 py-8 text-charcoal">
      <SignInHeading creating={mode === "create"} />
      <DeletedNotice />

      <div className="shell">
        <div className="surface flex flex-col gap-3.5 p-6">
          {stage !== "sent" && <GoogleSignInOption />}
          {stage === "sent" ? (
            <>
              <SentMessage creating={mode === "create"} email={email.trim()} />
              <SignInCodeForm onVerify={verifyCode} />
              <Button variant="ghost" size="sm" className="self-center" onClick={() => setStage("idle")}>
                Back
              </Button>
            </>
          ) : mode === "password" ? (
            <PasswordSignInForm
              email={email}
              setEmail={setEmail}
              onSignedIn={leaveSignIn}
              onUseLink={() => switchMode("link")}
            />
          ) : (
            <>
              <SignInForm
                email={email} setEmail={setEmail} stage={stage} message={message} onSubmit={submitEmail}
                submitLabel={mode === "create" ? "Create account" : "Send me a sign-in link"}
              />
              <ModeLinks mode={mode} onSwitch={switchMode} />
            </>
          )}
        </div>
      </div>

      <p className="ground-muted ts text-center text-tiny text-graphite">
        {mode === "create"
          ? "By creating an account you accept how this test version handles your data: "
          : "Other accounts never see your data. How it is handled: "}
        <Link href="/privacy" className="underline">Privacy</Link>
      </p>
    </main>
  );
}

function GoogleSignInOption() {
  return (
    <>
      <Button type="button" variant="secondary" size="lg" block onClick={continueWithGoogle}>
        Continue with Google
      </Button>
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-0 flex-1 border-t border-hairline" />
        <span className="text-tiny text-graphite">or</span>
        <span className="h-0 flex-1 border-t border-hairline" />
      </div>
    </>
  );
}

function SignInHeading({ creating }: { creating: boolean }) {
  const [lead, last] = creating ? ["Create your", "account."] : ["Welcome", "back."];
  return (
    <div className="flex flex-col gap-3">
      <Splash compact />
      <p className="ground-muted mt-2 text-overline font-semibold uppercase tracking-[0.18em]">{APP_TAGLINE}</p>
      <h1 className="ground m-0 flex flex-col text-display-md leading-[0.95] tracking-display-md">
        <span className="font-accent text-display-md font-normal leading-[1] tracking-normal">{lead}</span>
        {" "}
        <span className="font-display text-display-md">{last}</span>
      </h1>
      <p className="ground-muted text-caption font-normal">
        {creating
          ? "Enter your email. We send a link to finish setting up."
          : "Sign in once and stay signed in. Use the link in the email, or your password."}
      </p>
    </div>
  );
}

function SentMessage({ creating, email }: { creating: boolean; email: string }) {
  // Sign in: neutral copy, true for both cases (PR #246 review r3, finding 2): an unknown address
  // never actually gets a link — Supabase refuses the request server-side — so the old "Check
  // your email. Tap the link…" claim was false for it. This wording holds either way.
  // Create: every address gets an email (a known one simply gets a sign-in email). Whether it also
  // carries a code depends on the server's mail template, so the copy never promises one (JA-010).
  // The address is the one the person typed, so a typo shows before they wait on the inbox; it says
  // nothing about whether it has an account. role="status" announces the change, since the button
  // that had focus is gone; the ref moves focus here so it does not drop to the page.
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const address = <span className="break-all font-medium text-charcoal">{email}</span>;
  return (
    <p ref={ref} role="status" tabIndex={-1} className="text-body-sm font-normal text-graphite outline-none">
      {creating
        ? <>We sent an email to {address}. Open its link to finish, or use the code if it shows one.</>
        : <>If {address} has an account, we sent a sign-in link. Check your inbox.</>}
    </p>
  );
}

/** The small links under the email form: password or create account, or back to sign in. Ghost
 *  buttons (DESIGN.md §Buttons): words in the card, a wash under the finger, never a second fill
 *  competing with the primary above them. */
function ModeLinks({ mode, onSwitch }: { mode: Mode; onSwitch: (to: Mode) => void }) {
  if (mode === "create") {
    return (
      <Button variant="ghost" size="sm" className="self-center" onClick={() => onSwitch("link")}>
        Already have an account? Sign in
      </Button>
    );
  }
  return (
    <div className="flex flex-col items-center gap-2">
      <Button variant="ghost" size="sm" onClick={() => onSwitch("password")}>
        Use a password instead
      </Button>
      <Button variant="ghost" size="sm" onClick={() => onSwitch("create")}>
        New here? Create an account
      </Button>
    </div>
  );
}

type SignInFormProps = {
  email: string;
  setEmail: (value: string) => void;
  stage: Stage;
  message: string;
  onSubmit: (e: React.FormEvent) => void;
  submitLabel: string;
};

function SignInForm({ email, setEmail, stage, message, onSubmit, submitLabel }: SignInFormProps) {
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3.5">
      <label htmlFor="email" className=" pl-1.5 text-tiny text-graphite">
        Email
      </label>
      <input
        id="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        className="well tap h-[52px] w-full rounded-[16px] bg-transparent px-4 text-body-sm font-normal text-charcoal outline-none placeholder:text-muted"
      />
      {/* The panel's one primary (DESIGN.md §Buttons, lg): while the send is in flight its dots hold
          the label's width, so the card never jumps. */}
      <Button type="submit" variant="primary" size="lg" block status={stage === "sending" ? "pending" : undefined}>
        {submitLabel}
      </Button>
      {stage === "error" && <p role="alert" className="text-tiny text-alert">{message}</p>}
    </form>
  );
}

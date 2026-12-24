// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAttemptLimits } from "@/app/sign-in/attempt-limit";

type OtpArgs = { email: string; create: boolean; next: string };
const signInWithOtp = vi.fn(async (_args: OtpArgs) => ({ error: null as { code: string } | null }));
const verifyOtp = vi.fn(async (_args: unknown) => ({ error: { code: "invalid_code" } }));
vi.mock("next/navigation", () => ({ useRouter: vi.fn(() => ({ replace: vi.fn() })) }));
vi.mock("@/lib/sign-in-client", async (orig) => {
  const actual = await orig<typeof import("@/lib/sign-in-client")>();
  return { LIMITED_CODES: actual.LIMITED_CODES, UNAVAILABLE_CODES: actual.UNAVAILABLE_CODES,
    signInAuth: () => ({ signInWithOtp, verifyOtp }) };
});
vi.mock("@/lib/supabase/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase/client")>()),
  browserClient: () => ({ auth: {} }),
  callbackRedirectUrl: () => "http://localhost/auth/callback",
}));
vi.mock("@/app/sign-in/password", () => ({ signInWithPassword: vi.fn(() => new Promise(() => {})) }));

import SignInPage from "@/app/sign-in/page";
import { signedOutHref } from "@/components/AuthGate";
import { OtherTabCard, SignedOutCard, UnsavedChangesCard } from "@/components/GateShell";
import { PasswordSignInForm } from "@/components/PasswordSignInForm";
import { SignInCodeForm } from "@/components/SignInCodeForm";

const FAILED = "That did not send. Check the address and try again.";
const WAIT = "Too many tries. Wait a few minutes, then try again.";
const OFFLINE = "Could not reach the sign-in service. Check your connection and try again.";
const signInUrl = (next: string, frag = "") => `/sign-in?next=${encodeURIComponent(next)}${frag}`;
const btn = (name: string) => screen.getByRole("button", { name });
const qBtn = (name: string) => screen.queryByRole("button", { name });
const openCreate = () => fireEvent.click(btn("New here? Create an account"));
const lastOtp = () => signInWithOtp.mock.calls[0][0];
const sentCopy = (addr: string) => `If ${addr} has an account, we sent a sign-in link. Check your inbox.`;

async function submit(address: string) {
  const email = screen.getByRole("textbox");
  fireEvent.change(email, { target: { value: address } });
  fireEvent.submit(email.closest("form")!);
  await waitFor(() => expect(signInWithOtp).toHaveBeenCalledTimes(1));
}
async function sentNext(url: string) {
  window.history.replaceState(null, "", url);
  render(<SignInPage />);
  await submit("tester@example.com");
  return lastOtp().next;
}
function reset() {
  cleanup(); signInWithOtp.mockReset().mockResolvedValue({ error: null });
  verifyOtp.mockClear(); resetAttemptLimits(); window.history.replaceState(null, "", "/");
}
beforeEach(reset);
afterEach(reset);

describe("sign-in / create-account contract (JA-010) and enumeration guard", () => {
  it("sends create=false on sign-in, after leaving create mode, and drops stale in-flight sends", async () => {
    render(<SignInPage />); await submit(" tester@example.com ");
    expect([lastOtp().email, lastOtp().create]).toEqual(["tester@example.com", false]);
    reset(); render(<SignInPage />); openCreate();
    fireEvent.click(btn("Already have an account? Sign in")); await submit("tester@example.com");
    expect(lastOtp().create).toBe(false);
    reset();
    let resolveSend: (v: { error: { code: string } | null }) => void = () => {};
    signInWithOtp.mockImplementationOnce(() => new Promise((r) => { resolveSend = r; }));
    render(<SignInPage />); await submit("no-account@example.com"); openCreate();
    await act(async () => resolveSend({ error: null }));
    expect([Boolean(btn("Create account")), screen.queryByText(/we sent/i), qBtn("Use the code instead")])
      .toEqual([true, null, null]);
  });

  it("shows create-account copy without promising a code and sends create=true trimmed", async () => {
    render(<SignInPage />); openCreate();
    expect([Boolean(screen.getByRole("heading", { name: "Create your account." })),
      Boolean(screen.getByText("Enter your email. We send a link to finish setting up.")),
      screen.queryByText(/link and a code/i), Boolean(btn("Create account")), qBtn("Use a password instead")])
      .toEqual([true, true, null, true, null]);
    await submit("  new-person@example.com ");
    expect(lastOtp()).toEqual({ email: "new-person@example.com", create: true, next: "/" });
    await waitFor(() => expect(screen.getByRole("status").textContent)
      .toBe("We sent an email to new-person@example.com. Open its link to finish, or use the code if it shows one."));
    expect(btn("Use the code instead")).toBeTruthy();
  });

  it.each([false, true])("checks email OTP code (create=%s)", async (create) => {
    const email = create ? "new-person@example.com" : "has-account@example.com";
    render(<SignInPage />); if (create) openCreate(); await submit(email);
    fireEvent.click(await screen.findByRole("button", { name: "Use the code instead" }));
    const code = screen.getByLabelText("Code from the email");
    fireEvent.change(code, { target: { value: "12345678" } }); fireEvent.submit(code.closest("form")!);
    await waitFor(() => expect(verifyOtp).toHaveBeenCalledTimes(1));
    expect(verifyOtp.mock.calls[0][0]).toEqual({ email, token: "12345678", type: "email" });
  });

  it.each([
    [true, "send_failed", FAILED, true], [true, "auth_rate_limited", WAIT, false],
    [false, "send_failed", FAILED, false], [false, "rate_limited", WAIT, false],
    [false, "offline", OFFLINE, false], [false, "auth_unavailable", OFFLINE, false],
    [false, "rate_limit_unavailable", OFFLINE, false], [false, "failed", OFFLINE, false],
    [false, "internal", OFFLINE, false],
  ])("handles create=%s error=%s", async (create, code, copy, noCodeBtn) => {
    signInWithOtp.mockResolvedValueOnce({ error: { code } });
    render(<SignInPage />); if (create) openCreate();
    await submit(create ? "new-person@example.com" : "someone@example.com");
    expect(await screen.findByText(copy)).toBeTruthy();
    if (copy !== FAILED) expect(screen.queryByText(FAILED)).toBeNull();
    if (noCodeBtn) expect(qBtn("Use the code instead")).toBeNull();
  });

  it.each(["has-account@example.com", "no-account@example.com"])("neutral copy and focus for %s", async (addr) => {
    render(<SignInPage />); await submit(addr);
    const status = screen.getByRole("status");
    expect([status.textContent, screen.queryByText(FAILED)]).toEqual([sentCopy(addr), null]);
    await waitFor(() => expect(document.activeElement).toBe(status));
  });
});

describe("focus when the sign-in view changes", () => {
  const press = (name: string) => { btn(name).focus(); fireEvent.click(btn(name)); };
  it("moves to the heading of the new view, to the code box, and stays put on load", async () => {
    render(<SignInPage />); expect(document.activeElement).toBe(document.body);
    const heading = screen.getByRole("heading", { level: 1 });
    for (const [name, title] of [["New here? Create an account", "Create your account."], ["Already have an account? Sign in", "Welcome back."],
      ["Use a password instead", "Welcome back."], ["Back to the email link", "Welcome back."]]) {
      press(name); expect([document.activeElement === heading, heading.textContent]).toEqual([true, title]);
    }
    await submit("tester@example.com");
    press("Use the code instead"); expect(document.activeElement).toBe(screen.getByLabelText("Code from the email"));
    press("Back"); expect(document.activeElement).toBe(heading);
  });
});

describe("return fragment preservation and button variants", () => {
  it.each([
    ["/foods?from=plan", "#shopping", "/foods?from=plan#shopping"], ["/foods", "#recipes", "/foods#recipes"],
    ["/settings", "#goals", "/settings#goals"], ["/foods#recipes", "#shopping", "/foods#recipes"],
  ])("returns %s%s -> %s", async (next, frag, want) => { expect(await sentNext(signInUrl(next, frag))).toBe(want); });

  it.each([
    ["/foods", "#access_token=abc&type=bearer", "/foods"], ["/foods", "#error=access_denied", "/foods"],
    ["/foods", "#//evil.example", "/foods"], ["//evil.example", "#shopping", "/"],
    ["https://evil.example", "#shopping", "/"],
  ])("strips unsafe target %s%s", async (next, frag, want) => {
    const sent = await sentNext(signInUrl(next, frag));
    expect(new URL(sent, window.location.origin).origin).toBe(window.location.origin);
    expect(sent.split("#")[0]).toBe(want);
    if (want !== "/") expect(sent).toBe(want);
  });

  it("preserves safe fragments in signedOutHref and renders button system variants", async () => {
    const cls = (el: HTMLElement) => el.className.split(/\s+/);
    const hasCls = (el: HTMLElement, want: string[]) => expect(cls(el)).toEqual(expect.arrayContaining(want));
    expect([signedOutHref("/foods", "?from=plan", "#shopping"), signedOutHref("/settings", "", "#goals"),
      signedOutHref("/foods", "", "#access_token=abc")])
      .toEqual([signInUrl("/foods?from=plan#shopping"), signInUrl("/settings#goals"), signInUrl("/foods")]);
    render(<SignInPage />); hasCls(btn("Send me a sign-in link"), ["btn", "btn-primary", "btn-lg", "btn-block"]);
    for (const n of ["Use a password instead", "New here? Create an account"]) hasCls(btn(n), ["btn-ghost", "btn-sm"]);
    for (const b of screen.getAllByRole("button")) expect(b.className).not.toMatch(/h-\[52px\]|btn-ink|pill-in|opacity-60/);
    cleanup();
    render(<PasswordSignInForm email="a@example.com" setEmail={() => {}} onSignedIn={() => {}} onUseLink={() => {}} />);
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    await act(async () => { fireEvent.submit(btn("Sign in").closest("form")!); });
    const busy = screen.getByRole("button", { name: "Sign in", busy: true }) as HTMLButtonElement;
    expect([busy.dataset.status, busy.disabled, Boolean(busy.querySelector(".btn-dots"))]).toEqual(["pending", true, true]);
    cleanup(); render(<SignInCodeForm onVerify={async () => null} />);
    hasCls(btn("Use the code instead"), ["btn-tertiary", "btn-block"]); fireEvent.click(btn("Use the code instead"));
    hasCls(btn("Use the code"), ["btn-primary", "btn-lg", "btn-block"]);
    for (const c of [<UnsavedChangesCard key="u" onRetry={() => {}} />, <OtherTabCard key="o" waiting={false} onUseHere={() => {}} />]) {
      expect(renderToStaticMarkup(c)).toMatch(/<button[^>]*class="btn btn-primary btn-lg btn-block mt-2"/);
    }
    expect(renderToStaticMarkup(<SignedOutCard href="/sign-in" />))
      .toMatch(/<a href="\/sign-in" class="btn btn-primary btn-lg btn-block mt-2">Sign in<\/a>/);
  });
});

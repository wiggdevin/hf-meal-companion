// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.example/" }
/** A coach's code works once, so a page's address does not keep it: the way through the sign-in carries it. Synthetic accounts and codes only. */
import "fake-indexeddb/auto";
import { StrictMode, useEffect } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Told = (event: string, session: { user: { id: string } } | null) => void;
const nav = vi.hoisted(() => { const replace = vi.fn(); return { pathname: "/train", replace, router: { replace } }; });
const auth = vi.hoisted(() => ({ tell: null as unknown, user: null as string | null, onboarded: null as string | null, otp: vi.fn(async (_args: { next: string }): Promise<{ error: { code: string } | null }> => ({ error: null })) }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname, useRouter: () => nav.router }));
vi.mock("@/lib/supabase/client", async (load) => ({ ...(await load<typeof import("@/lib/supabase/client")>()), browserClient: () => ({
  auth: {
    getSession: async () => ({ data: { session: auth.user && { user: { id: auth.user } } } }),
    onAuthStateChange: (told: unknown) => { auth.tell = told; return { data: { subscription: { unsubscribe() {} } } }; },
  },
  from: () => ({ select: () => ({ maybeSingle: async () => ({ data: { first_opened_at: "2026-12-24T10:00:00.000Z", onboarded_at: auth.onboarded } }) }) }),
}) }));
vi.mock("@/lib/sign-in-client", async (load) => ({ ...(await load<typeof import("@/lib/sign-in-client")>()), signInAuth: () => ({
  signInWithOtp: auth.otp, verifyOtp: async () => ({ error: null }), signInWithPassword: async () => ({ error: null }),
}) }));
vi.mock("@/lib/sync/settings", () => ({ captureTimeZone: vi.fn(async () => true) }));
vi.mock("@/lib/device/legacy-adoption", () => ({ adoptLegacyDevice: vi.fn(async () => ({ copied: 0, heldOps: 0 })) }));

import SignInPage from "@/app/sign-in/page";
import AuthGate from "@/components/AuthGate";
import { currentAccountOrNull } from "@/lib/device/account";
import { beginDeparture, reloadTarget } from "@/lib/device/departure";
import { safeNextPath } from "@/lib/server/http";
import { dropInvite, heldInvite } from "@/lib/training/held-invite";
import { withoutInvite } from "@/lib/training/limits";
import { grantAllLocks, newPage } from "@/tests/helpers/new-page";

const TOKEN = "A".repeat(43), ORIGIN = "https://app.example", INVITE = `/train?coach=${TOKEN}`, LOG = "/?log=voice&slot=meal-2";
const signIn = (next: string) => `/sign-in?next=${encodeURIComponent(next)}`;
const address = () => window.location.href.slice(ORIGIN.length);
const wait = () => act(async () => { await new Promise((go) => setTimeout(go, 20)); });
/** What the page finds in its address when it is first drawn. */
let found: string[] = [];
function Page() { useEffect(() => { found = [...found, address()]; }, []); return <p>The page</p>; }
const at = (path: string) => { window.history.replaceState(null, "", path); nav.pathname = window.location.pathname; };
const open = async (path: string, user: string | null) => { auth.user = user; at(path); render(<AuthGate><Page /></AuthGate>); await wait(); };
const openSignedOut = (path: string) => open(path, null);
const link = () => screen.getByRole("link", { name: "Sign in" }).getAttribute("href");
const signedInElsewhere = async () => { await act(async () => { (auth.tell as Told)("SIGNED_IN", { user: { id: "user-a" } }); }); await wait(); };
const kept = () => heldInvite(currentAccountOrNull()!);
/** The browser leaves the page, and can show it again later as it was left. */
const leave = () => act(() => { window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); });

const real = window.location;
const go = { assign: vi.fn((_to: string) => {}), replace: vi.fn((_to: string) => {}) };
beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); found = []; auth.onboarded = "2026-12-24T10:30:00.000Z"; vi.clearAllMocks();
  vi.stubGlobal("location", { ...go, get href() { return real.href; }, get origin() { return real.origin; }, get pathname() { return real.pathname; },
    get search() { return real.search; }, get hash() { return real.hash; } });
  await newPage(null); grantAllLocks();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("an address without a coach's code", () => {
  it.each([
    [INVITE, "/train"], [`${ORIGIN}${INVITE}`, `${ORIGIN}/train`], [`${INVITE}#top`, "/train#top"], [`${INVITE}&day=2&view=a%20b#top`, "/train?day=2&view=a%20b#top"],
    [`/train?day=2&coach=${TOKEN}`, "/train?day=2"], [`/train?day=2&coach=${TOKEN}&view=a`, "/train?day=2&view=a"],
    [`${INVITE}&coach=${TOKEN}&day=2&coach=`, "/train?day=2"], [`${INVITE}&coach=${TOKEN}`, "/train"],
    [signIn(INVITE), signIn("/train")], [signIn(`${INVITE}#top`), signIn("/train#top")], [signIn(`${INVITE}&day=2`), signIn("/train?day=2")],
    [`${signIn(`/train?day=2&coach=${TOKEN}`)}&error=x`, `${signIn("/train?day=2")}&error=x`], [`${signIn(INVITE)}&error=x`, `${signIn("/train")}&error=x`],
    [signIn(`${INVITE}%20`), signIn("/train")], [signIn(`${INVITE}%20&day=2#top`), signIn("/train?day=2#top")], [signIn(`${INVITE}&coach=${TOKEN}&day=2`), signIn("/train?day=2")],
  ])("%s is %s", (from, to) => { expect(withoutInvite(from)).toBe(to); });
  it.each(["/", "/train", "/train?day=2#coach=x", LOG, "/foods?q=coach", "/foods?mycoach=a&coaches=b", signIn(LOG), "/foods?q=%E0%A4%A&x"])(
    "%s stays as it is", (path) => { expect(withoutInvite(path)).toBe(path); });
  it("is what a page is loaded again with, with the rest of the address", async () => {
    const cached = (...paths: string[]) => async (url: string) => paths.includes(url.slice(ORIGIN.length));
    expect(await reloadTarget(`${ORIGIN}${INVITE}&day=2#top`, null)).toBe(`${ORIGIN}/train?day=2#top`);
    expect(await reloadTarget(`${ORIGIN}${INVITE}`, cached("/", "/train"))).toBe(`${ORIGIN}/train`);
    expect(await reloadTarget(`${ORIGIN}${INVITE}`, cached("/", INVITE))).toBe("/");
    expect(await reloadTarget(`${ORIGIN}${INVITE}`, async () => { throw new Error("x"); })).toBe("/");
  });
});

describe("a page with someone signed in", () => {
  it("finds its whole address", async () => { await open(`${INVITE}&day=2#top`, "user-a"); expect(found).toEqual([`${INVITE}&day=2#top`]); });
  it.each([[`${INVITE}&day=2#top`, "/train?day=2#top"], [INVITE, "/train"], [LOG, LOG]])(
    "opened as %s, is loaded again as %s after a departure", async (from, to) => {
      await open(from, "user-a"); await act(async () => { await beginDeparture(); }); await vi.waitFor(() => expect(go.replace.mock.calls).toEqual([[`${ORIGIN}${to}`]]));
    });
});

describe("the signed-out page", () => {
  it("has the code in its sign-in link, and no longer in the address or in this step of the history", async () => {
    const steps = window.history.length; await openSignedOut(`${INVITE}&day=2#top`);
    expect([link(), address(), window.history.length]).toEqual([signIn(`${INVITE}&day=2#top`), "/train?day=2#top", steps]);
  });
  it.each([LOG, "/train?day=2#top", "/foods"])("leaves %s as it is, also for a sign-in that arrives here", async (path) => {
    await openSignedOut(path); const change = vi.spyOn(window.history, "replaceState"); expect([link(), address()]).toEqual([signIn(path), path]);
    leave(); expect(link()).toBe(signIn(path));
    await signedInElsewhere(); expect([found, change.mock.calls, kept()]).toEqual([[path], [], null]);
  });
  it("keeps the code for the account whose sign-in arrives here, from another tab, and only once", async () => {
    await openSignedOut(`${INVITE}&day=2#top`); await signedInElsewhere(); expect([screen.getByText("The page").tagName, found, kept()]).toEqual(["P", ["/train?day=2#top"], TOKEN]);
    dropInvite(currentAccountOrNull()!, TOKEN); await signedInElsewhere(); expect([address(), kept()]).toEqual(["/train?day=2#top", null]);
  });
  it("keeps nothing when the link was to another page", async () => {
    await openSignedOut(`/foods?coach=${TOKEN}`); await signedInElsewhere(); expect([found, kept()]).toEqual([["/foods"], null]);
  });
  it("keeps it for a new account too, while that one is set up", async () => {
    auth.onboarded = null; await openSignedOut(INVITE); await signedInElsewhere(); expect([nav.replace.mock.calls, address(), kept()]).toEqual([[["/onboarding"]], "/train", TOKEN]);
  });
  it("has it nowhere once it is left in Strict Mode too, which runs the effects twice", async () => {
    auth.user = null; at(INVITE); render(<StrictMode><AuthGate><Page /></AuthGate></StrictMode>); await wait(); expect([link(), address()]).toEqual([signIn(INVITE), "/train"]);
    leave(); expect(link()).toBe(signIn("/train")); await signedInElsewhere(); expect(kept()).toBeNull();
  });
  it("has the code nowhere any more once it is left", async () => {
    await openSignedOut(`${INVITE}&day=2`); leave(); expect([link(), address()]).toEqual([signIn("/train?day=2"), "/train?day=2"]);
    await signedInElsewhere(); expect([found, kept()]).toEqual([["/train?day=2"], null]);
  });
});

describe("the sign-in page", () => {
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const press = async (name: string) => { fireEvent.click(screen.getByRole("button", { name })); await wait(); };
  const submit = async (label: string) => { fireEvent.submit(screen.getByLabelText(label).closest("form")!); await wait(); };
  const openFor = (next: string) => { at(signIn(next)); render(<SignInPage />); };
  const email = async (create: boolean) => { if (create) await press("New here? Create an account"); type("Email", "tester@example.com"); await submit("Email"); };
  /** Every way to sign in, and the address each one goes on to. */
  const ways: [string, () => Promise<unknown>][] = [
    ["with a password", async () => {
      await press("Use a password instead"); type("Email", "tester@example.com"); type("Password", "synthetic"); await submit("Password"); return go.replace.mock.calls;
    }],
    ["with the code from the email", async () => {
      await email(false); await press("Use the code instead"); type("Code from the email", "12345678"); await submit("Code from the email"); return go.replace.mock.calls;
    }],
    ["with the link in the email", async () => { await email(false); return auth.otp.mock.calls.map(([{ next }]) => [next]); }],
    ["with the link in the email, to a new account", async () => { await email(true); return auth.otp.mock.calls.map(([{ next }]) => [next]); }],
    ["through Google", async () => { await press("Continue with Google"); return go.assign.mock.calls.map(([to]) => [safeNextPath(new URL(to).searchParams.get("next"))]); }],
  ];
  it.each(ways)("goes on to the whole address %s", async (_, take) => { openFor(INVITE); expect(await take()).toEqual([[INVITE]]); });
  it.each(ways)("goes on to the food someone wants to log %s, and leaves its own address as it is", async (_, take) => {
    openFor(LOG); const change = vi.spyOn(window.history, "replaceState"); expect([await take(), address(), change.mock.calls]).toEqual([[[LOG]], signIn(LOG), []]);
  });
  it.each([["", false], [" to a new account", true]])("does not keep the code in its own address once the email%s is on its way with it", async (_, create) => {
    openFor(`${INVITE}&day=2`); const steps = window.history.length; await email(create);
    expect([auth.otp.mock.calls[0][0].next, address(), window.history.length]).toEqual([`${INVITE}&day=2`, signIn("/train?day=2"), steps]);
  });
  it("does not keep it either when the person chose another way before the email was sent", async () => {
    let sent = () => {}; auth.otp.mockReturnValueOnce(new Promise((done) => { sent = () => done({ error: null }); }));
    openFor(INVITE); await email(false); expect(address()).toBe(signIn(INVITE)); await press("Use a password instead"); await act(async () => { sent(); }); expect(address()).toBe(signIn("/train"));
    type("Password", "synthetic"); await submit("Password"); expect(go.replace.mock.calls).toEqual([[INVITE]]);
  });
  it("leaves a page that was opened before the email answer came as it is", async () => {
    let sent = () => {}; auth.otp.mockReturnValueOnce(new Promise((done) => { sent = () => done({ error: null }); }));
    openFor(INVITE); await email(false); at(`${INVITE}&day=3`); await act(async () => { sent(); }); expect(address()).toBe(`${INVITE}&day=3`);
  });
  it("keeps it while no email was sent", async () => {
    auth.otp.mockResolvedValueOnce({ error: { code: "send_failed" } }); openFor(INVITE); await email(false); expect(address()).toBe(signIn(INVITE));
  });
  it("still passes it on after the email, with a second email, Google or a password", async () => {
    openFor(INVITE); await email(false); await press("Back"); await submit("Email"); await press("Back"); expect(auth.otp.mock.calls.map(([{ next }]) => next)).toEqual([INVITE, INVITE]);
    await press("Continue with Google"); expect(new URL(go.assign.mock.calls[0][0]).searchParams.get("next")).toBe(INVITE);
    await press("Use a password instead"); type("Password", "synthetic"); await submit("Password"); expect(go.replace.mock.calls).toEqual([[INVITE]]);
  });
  it.each([["shown again as it was left", false], ["loaded again", true]])("goes on to the page without it once it is %s, and the email has it still", async (_, again) => {
    openFor(INVITE); await email(false); leave();
    if (again) { cleanup(); render(<SignInPage />); await email(false); }
    await press("Use the code instead"); type("Code from the email", "12345678"); await submit("Code from the email");
    expect([go.replace.mock.calls, auth.otp.mock.calls[0][0].next]).toEqual([[["/train"]], INVITE]);
  });
  it("does not keep the code in its own address once Google's page comes after it", async () => {
    openFor(`${INVITE}&day=2`); expect(address()).toContain(TOKEN); await press("Continue with Google"); expect(address()).toBe(signIn("/train?day=2"));
  });
  it("takes the code along on a second press while Google's page is on its way, and no longer once it was left", async () => {
    const asked = () => go.assign.mock.calls.map(([to]) => new URL(to).searchParams.get("next"));
    openFor(INVITE); await press("Continue with Google"); await press("Continue with Google"); expect(asked()).toEqual([INVITE, INVITE]);
    leave(); await press("Continue with Google"); expect(asked()).toEqual([INVITE, INVITE, "/train"]);
  });
});

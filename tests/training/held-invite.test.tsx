// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.example/" }
/** A coach's invite that a brand-new person opens is kept while they set up the account. Synthetic accounts and codes only. */
import "fake-indexeddb/auto";
import { inspect } from "node:util";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => { const replace = vi.fn(); return { pathname: "/train", replace, router: { replace } }; });
const auth = vi.hoisted(() => ({ user: "user-a", onboarded: null as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname, useRouter: () => nav.router }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: { getSession: async () => ({ data: { session: { user: { id: auth.user } } } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
  from: () => ({ select: () => ({ maybeSingle: async () => ({ data: { first_opened_at: "2026-12-24T10:00:00.000Z", onboarded_at: auth.onboarded } }) }) }),
}) }));
vi.mock("@/lib/sync/settings", () => ({ captureTimeZone: vi.fn(async () => true) }));
vi.mock("@/lib/device/legacy-adoption", () => ({ adoptLegacyDevice: vi.fn(async () => ({ copied: 0, heldOps: 0 })) }));

import AuthGate from "@/components/AuthGate";
import FirstRun from "@/components/jados/FirstRun";
import OnboardingFlow from "@/components/Onboarding/OnboardingFlow";
import { currentAccountOrNull } from "@/lib/device/account";
import { __setDepartureDeps, beginDeparture } from "@/lib/device/departure";
import { eraseDeletedAccountHere } from "@/lib/device/erase";
import { signOutHere } from "@/lib/device/sign-out";
import { takeHeldClub } from "@/lib/social/held-club";
import { dropInvite, heldInvite, holdInvite } from "@/lib/training/held-invite";
import { grantAllLocks, newPage } from "@/tests/helpers/new-page";

const [TOKEN, OTHER, HOUR] = ["A".repeat(43), "B".repeat(43), 3_600_000];
let said: string[] = [];
/** The sign-in as this phone stores it. */
const signedIn = (id: string | null) => {
  document.cookie = `sb-meal-auth-token=${id === null ? "; Max-Age=0" : `base64-${btoa(JSON.stringify({ user: { id } }))}`}; Path=/; Secure`;
};
/** Opens this address with this account signed in, as a page that was just loaded. */
const open = async (address: string, user = "user-a", page = <main>The page</main>) => {
  cleanup(); auth.user = user; signedIn(user); nav.replace.mockClear(); window.history.replaceState(null, "", address); nav.pathname = window.location.pathname;
  render(<AuthGate>{page}</AuthGate>); await act(async () => { await new Promise((go) => setTimeout(go, 20)); });
};
const here = () => currentAccountOrNull()!;
const port = { signOut: async () => ({ error: null }), getSession: async () => ({ data: { session: null } }) };
/** Everything this phone stores, in any account. */
const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
/** The next page this phone loads: every departure ends in one. */
const nextPage = async () => { cleanup(); vi.resetModules(); await import("@/lib/training/held-invite"); };

beforeEach(async () => {
  vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); said = []; auth.onboarded = null;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://meal.example"); signedIn(null);
  await newPage(null); grantAllLocks(); __setDepartureDeps({ reload: () => undefined, quietMs: 50 });
  const note = (...words: unknown[]) => { said = [...said, inspect(words, { depth: 9 })]; };
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation(note);
  vi.stubGlobal("fetch", vi.fn(async (...request: unknown[]) => { note(...request); throw new TypeError("Failed to fetch"); }));
});
/** Nothing in any of these cases writes the code to the console or sends it anywhere. */
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); expect(said.join("\n")).not.toContain(TOKEN); });

describe("a link opened before the account is set up", () => {
  it("goes to the setup, and the code is kept for this account", async () => {
    await open(`/train?coach=${TOKEN}`);
    expect([nav.replace.mock.calls, heldInvite(here())]).toEqual([[["/onboarding"]], TOKEN]);
  });
  it("to a club goes to the setup too, and the club is kept for Community", async () => {
    await open("/community?club=austin-tempo");
    expect(nav.replace.mock.calls).toEqual([["/onboarding"]]);
    const h = here(); expect([takeHeldClub(h), takeHeldClub(h)]).toEqual(["austin-tempo", null]);
  });
  it("keeps the link to a shopping list too, next to a coach's invite, and drops each by itself", async () => {
    const list = () => heldInvite(here(), Date.now(), "list");
    await open(`/shop#join=${OTHER}`); expect([nav.replace.mock.calls, list(), heldInvite(here())]).toEqual([[["/onboarding"]], OTHER, null]);
    await open(`/train?coach=${TOKEN}`); expect([list(), heldInvite(here())]).toEqual([OTHER, TOKEN]);
    dropInvite(here(), TOKEN); expect([list(), heldInvite(here())]).toEqual([OTHER, null]);
    dropInvite(here(), OTHER, "list"); expect(stored()).not.toMatch(/A{43}|B{43}/);
    await open(`/shop#join=${OTHER}`); expect(await signOutHere(port, "user-a")).toBe("leaving"); await nextPage(); expect(stored()).not.toContain(OTHER);
  });
  it.each([["is not a complete code", "/train?coach=hello"], ["is on another page", `/?coach=${TOKEN}`], ["holds no code", "/train"]])(
    "that %s goes to the setup too, and nothing is kept", async (_, address) => {
      await open(address); expect(nav.replace.mock.calls).toEqual([["/onboarding"]]); expect(stored()).not.toMatch(/coach-invite|A{43}/);
    });
  it("goes to the setup when the storage is blocked", async () => {
    const blocked = () => { throw new DOMException("blocked", "SecurityError"); };
    for (const use of ["setItem", "getItem", "removeItem", "key"] as const) vi.spyOn(Storage.prototype, use).mockImplementation(blocked);
    await nextPage(); await open(`/train?coach=${TOKEN}`); expect([nav.replace.mock.calls, heldInvite(here())]).toEqual([[["/onboarding"]], null]);
  });
  it("can get past the first setup screens when the storage is blocked", async () => {
    const blocked = () => { throw new DOMException("blocked", "SecurityError"); };
    for (const use of ["setItem", "getItem", "removeItem", "key"] as const) vi.spyOn(Storage.prototype, use).mockImplementation(blocked);
    await nextPage(); await open("/onboarding", "user-a", <FirstRun><OnboardingFlow /></FirstRun>);
    for (const name of [/Get started/, /Set my goal/]) await act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
    // The real setup form is up, and takes an answer.
    expect(await screen.findByRole("heading", { name: "Body" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Centimetres" }));
    expect(screen.getByRole("button", { name: "Centimetres" }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByRole("button", { name: "Skip for now" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("is left to the page when the account is set up already", async () => {
    auth.onboarded = "2026-12-24T10:30:00.000Z"; await open(`/train?coach=${TOKEN}`);
    expect(await screen.findByText("The page")).toBeTruthy(); expect(nav.replace).not.toHaveBeenCalled(); expect(stored()).not.toContain(TOKEN);
  });
});

describe("the kept code", () => {
  beforeEach(async () => { await open(`/train?coach=${TOKEN}`); expect(stored()).toContain(TOKEN); });
  it("is there for its own account when the app is opened again", async () => {
    await nextPage(); expect(heldInvite((await newPage("user-a"))!)).toBe(TOKEN);
  });
  it("is still there when the account goes on in another tab, which is no sign-out", async () => {
    expect(await beginDeparture()).toBe("leaving"); await nextPage(); expect(heldInvite((await newPage("user-a"))!)).toBe(TOKEN);
  });
  it("is never read or dropped by another account on this phone, and is gone once that one is signed in", async () => {
    const other = (await newPage("user-b"))!; expect(heldInvite(other)).toBeNull(); dropInvite(other, TOKEN); expect(stored()).toContain(TOKEN);
    signedIn("user-b"); await nextPage(); expect(stored()).not.toContain(TOKEN);
  });
  it("is still there when the stored session cannot be read for a moment", async () => {
    document.cookie = "sb-meal-auth-token=base64-eyJ1c2Vy; Path=/; Secure"; // Another tab is rewriting it.
    await nextPage(); expect(stored()).toContain(TOKEN);
  });
  it("is gone once the person signs out", async () => {
    expect(await signOutHere(port, "user-a")).toBe("leaving"); await nextPage(); expect(stored()).not.toContain(TOKEN);
  });
  it("is gone once the account is deleted", async () => {
    expect(await eraseDeletedAccountHere(port, "user-a")).toBe("leaving"); expect(stored()).not.toContain(TOKEN);
  });
  it("is gone from the phone after a day, also when Train is never opened", async () => {
    holdInvite(here(), TOKEN, Date.now() - 24 * HOUR); await nextPage(); expect(stored()).not.toContain(TOKEN);
  });
});

describe("what is kept", () => {
  it("lasts a day, and is not read from a time that is still to come", async () => {
    const h = (await newPage("user-a"))!, at = Date.now();
    holdInvite(h, TOKEN, at); expect(heldInvite(h, at + 24 * HOUR - 1)).toBe(TOKEN);
    expect(heldInvite(h, at + 24 * HOUR)).toBeNull(); expect(stored()).not.toContain(TOKEN);
    holdInvite(h, TOKEN, at + HOUR); expect(heldInvite(h, at)).toBeNull(); expect(stored()).not.toContain(TOKEN);
  });
  it("is replaced by a later one, and only its own answer drops it", async () => {
    const h = (await newPage("user-a"))!;
    holdInvite(h, OTHER); holdInvite(h, TOKEN); dropInvite(h, OTHER); expect(heldInvite(h)).toBe(TOKEN);
    dropInvite(h, TOKEN); expect(stored()).not.toContain(TOKEN);
  });
  it.each(["{", "7", "null", "{}", `{"token":"${TOKEN}"}`, `{"token":7,"at":1}`, `{"token":["${TOKEN}"],"at":NOW}`, `{"token":"${TOKEN}","at":"NOW"}`])("is nothing when the storage holds %s", async (value) => {
    const h = (await newPage("user-a"))!; localStorage.setItem("smc:u:user-a:coach-invite", value.replace("NOW", String(Date.now()))); expect(heldInvite(h)).toBeNull();
  });
});

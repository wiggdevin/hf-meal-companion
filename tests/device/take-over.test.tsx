// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://meal.example/" }
/** "Use here" in a second tab: a sign-in that ended while the first tab still held the lock must not open. */
import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { A, B, FakeLocks } from "./_harness";

vi.mock("next/navigation", () => { const router = { replace: vi.fn() }; return { usePathname: () => "/", useRouter: () => router }; });
vi.mock("@/lib/sync/settings", () => ({ captureTimeZone: vi.fn(async () => true) }));
vi.mock("@/components/ActivityMismatchPrompt", () => ({
  ActivityPromptProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/device/legacy-adoption", () => ({ adoptLegacyDevice: async () => ({ copied: 0, heldOps: 0 }) }));
/** The second tab's auth client: it is never told that the sign-in ended. */
const client = vi.hoisted(() => ({ session: null as unknown, event: (_event: string, _session: unknown) => {} }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: {
    getSession: async () => ({ data: { session: client.session }, error: null }),
    onAuthStateChange: (fn: typeof client.event) => { client.event = fn; return { data: { subscription: { unsubscribe: () => {} } } }; },
  },
  from: () => ({ select: () => ({ maybeSingle: async () => ({
    data: { first_opened_at: "2026-09-19T10:00:00.000Z", onboarded_at: "2026-09-21T12:00:00.000Z" } }) }) }),
}) }));

import AuthGate from "@/components/AuthGate";
import { isAccountReady, unbindAccount } from "@/lib/device/account";
import { __resetBoot, __setBootDeps, bootPhase } from "@/lib/device/boot";
import { __resetDeparture, __setDepartureDeps } from "@/lib/device/departure";
import { TAB_SIGNAL_KEY } from "@/lib/device/tab-signal";
import { __releaseWriter } from "@/lib/device/writer-lock";

const KEY = "sb-takeover-auth-token";
const store = (id: string) => {
  document.cookie = `${KEY}=base64-${Buffer.from(JSON.stringify({ user: { id } })).toString("base64url")}; Path=/; Secure`;
};
const announceFromFirstTab = (nonce: string) => window.dispatchEvent(new StorageEvent("storage", { key: TAB_SIGNAL_KEY,
  newValue: JSON.stringify({ type: "leaving", userId: A, nonce, from: "first-tab" }) }));
const remove = () => { document.cookie = `${KEY}=; Path=/; Max-Age=0; Secure`; };

const signedIn = { user: { id: A } };

describe.each(["Web Locks", "lease fallback"])("taking over from another tab (%s)", (kind) => {
  const reload = vi.fn();
  let box: HTMLDivElement, root: Root, firstTabCloses: () => void;
  const until = (check: () => void) => act(async () => { await vi.waitFor(check, { timeout: 3000 }); });
  const firstTabHoldsTheLock = () => {
    if (kind === "Web Locks") {
      void navigator.locks.request(`smc:writer:${A}`, {}, () => new Promise<void>((done) => { firstTabCloses = done; }));
      return;
    }
    const lease = `smc:device:writer:${A}`;
    localStorage.setItem(lease, JSON.stringify({ owner: "first-tab", until: Date.now() + 60_000 }));
    firstTabCloses = () => localStorage.removeItem(lease);
  };
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://takeover.supabase.co"); localStorage.clear(); reload.mockClear();
    __resetDeparture(); __resetBoot(); unbindAccount(); client.session = signedIn;
    __setDepartureDeps({ reload, quietMs: 0 }); __setBootDeps({ reload });
    Object.defineProperty(navigator, "locks", { value: kind === "Web Locks" ? new FakeLocks() : undefined, configurable: true });
    box = document.createElement("div"); document.body.append(box); root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => { root.unmount(); }); box.remove(); vi.restoreAllMocks(); remove(); __releaseWriter();
    __resetDeparture(); __resetBoot(); unbindAccount(); vi.unstubAllEnvs();
  });
  const render = () => act(async () => { root.render(<AuthGate><main data-testid="today">Today</main></AuthGate>); });
  const open = async () => { firstTabHoldsTheLock(); await render(); await until(() => expect(bootPhase()).toBe("elsewhere")); };
  const today = () => box.querySelector("[data-testid='today']");
  const takeOver = () => act(async () => {
    [...box.querySelectorAll("button")].find((b) => b.textContent === "Use here")!.click();
  });
  const leaves = async () => {
    await until(() => expect(reload).toHaveBeenCalledTimes(1));
    expect([today(), isAccountReady()]).toEqual([null, false]);
  };
  const opens = async () => {
    await until(() => expect(today()).not.toBeNull());
    expect([reload.mock.calls.length, isAccountReady()]).toEqual([0, true]);
  };

  it.each([["ended", remove], ["became another account's", () => store(B)]])("leaves when the stored sign-in %s before the lock was free", async (_n, change) => {
    store(A); await open(); await takeOver(); change(); firstTabCloses(); await leaves();
  });

  it("leaves when the stored sign-in had already ended when it was tapped", async () => {
    store(A); await open(); remove(); firstTabCloses(); await takeOver(); await leaves();
  });

  it.each([false, true])("leaves when news of a sign-in arrives after that sign-in ended (first tab still open: %s)", async (stillOpen) => {
    client.session = null; await render();
    for (let i = 0; i < 2; i += 1) announceFromFirstTab(`n-${i}`);
    if (stillOpen) firstTabHoldsTheLock();
    await act(async () => { client.event("SIGNED_IN", signedIn); });
    if (stillOpen) { await until(() => expect(bootPhase()).toBe("elsewhere")); await takeOver(); firstTabCloses(); }
    await leaves();
  });

  it("opens with a sign-in that is still stored", async () => {
    store(A); await open(); await takeOver(); firstTabCloses(); await opens();
  });

  it("opens while another tab is rewriting the sign-in, so only a part of it can be read", async () => {
    store(A); await open(); await takeOver();
    document.cookie = `${KEY}=base64-eyJ1c2Vy; Path=/; Secure`; firstTabCloses(); await opens();
  });

  it("stays closed when the browser stops letting the page read cookies", async () => {
    store(A); await open(); await takeOver();
    vi.spyOn(document, "cookie", "get").mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
    firstTabCloses(); await leaves();
  });
});

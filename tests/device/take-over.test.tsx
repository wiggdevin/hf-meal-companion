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
/** The second tab's auth client: signed in when the page opened, and never told that this ended. */
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: {
    getSession: async () => ({ data: { session: { user: { id: A } } }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
  },
  from: () => ({ select: () => ({ maybeSingle: async () => ({
    data: { first_opened_at: "2026-09-19T10:00:00.000Z", onboarded_at: "2026-09-21T12:00:00.000Z" } }) }) }),
}) }));

import AuthGate from "@/components/AuthGate";
import { isAccountReady, unbindAccount } from "@/lib/device/account";
import { __resetBoot, __setBootDeps, bootPhase } from "@/lib/device/boot";
import { __resetDeparture, __setDepartureDeps } from "@/lib/device/departure";
import { __releaseWriter } from "@/lib/device/writer-lock";

const KEY = "sb-takeover-auth-token";
const store = (id: string) => {
  document.cookie = `${KEY}=base64-${Buffer.from(JSON.stringify({ user: { id } })).toString("base64url")}; Path=/; Secure`;
};
const remove = () => { document.cookie = `${KEY}=; Path=/; Max-Age=0; Secure`; };

describe("taking over from another tab", () => {
  const reload = vi.fn();
  let box: HTMLDivElement, root: Root, firstTabCloses: () => void;
  const until = (check: () => void) => act(async () => { await vi.waitFor(check); });
  beforeEach(async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://takeover.supabase.co"); localStorage.clear(); reload.mockClear();
    __resetDeparture(); __resetBoot(); unbindAccount();
    __setDepartureDeps({ reload, quietMs: 0 }); __setBootDeps({ reload });
    const locks = new FakeLocks();
    Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
    void locks.request(`smc:writer:${A}`, {}, () => new Promise<void>((done) => { firstTabCloses = done; }));
    box = document.createElement("div"); document.body.append(box); root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => { root.unmount(); }); box.remove(); remove(); __releaseWriter();
    __resetDeparture(); __resetBoot(); unbindAccount(); vi.unstubAllEnvs(); vi.restoreAllMocks();
  });
  const open = async () => {
    await act(async () => { root.render(<AuthGate><main data-testid="today">Today</main></AuthGate>); });
    await until(() => expect(bootPhase()).toBe("elsewhere"));
  };
  const today = () => box.querySelector("[data-testid='today']");
  const takeOver = () => act(async () => {
    [...box.querySelectorAll("button")].find((b) => b.textContent === "Use here")!.click();
  });

  it.each([["ended", remove], ["became another account's", () => store(B)]])("leaves when the stored sign-in %s before the lock was free", async (_n, change) => {
    store(A); await open(); await takeOver();
    change(); firstTabCloses();
    await until(() => expect(reload).toHaveBeenCalledTimes(1));
    expect([today(), isAccountReady()]).toEqual([null, false]);
  });

  it("leaves when the stored sign-in had already ended when it was tapped", async () => {
    store(A); await open(); remove(); firstTabCloses(); await takeOver();
    await until(() => expect(reload).toHaveBeenCalledTimes(1));
    expect([today(), isAccountReady()]).toEqual([null, false]);
  });

  it.each([["readable", () => store(A)], ["not readable to begin with", remove]])("opens with a live sign-in that is %s", async (_n, prepare) => {
    prepare(); await open(); await takeOver(); firstTabCloses();
    await until(() => expect(today()).not.toBeNull());
    expect([reload.mock.calls.length, isAccountReady()]).toEqual([0, true]);
  });
});

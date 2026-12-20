// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => { const replace = vi.fn(); return { pathname: "/sign-in", replace, router: { replace } }; });
const sb = vi.hoisted(() => ({
  client: null as unknown,
  signedOut: { auth: {
    getSession: () => Promise.resolve({ data: { session: null } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  } } as unknown,
}));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname, useRouter: () => nav.router }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => sb.client }));
vi.mock("@/lib/sync/settings", () => ({ captureTimeZone: vi.fn(async () => true) }));
vi.mock("@/lib/device/legacy-adoption", () => ({ adoptLegacyDevice: vi.fn(async () => ({ copied: 0, heldOps: 0 })) }));
vi.mock("@/lib/device/forget", () => ({
  touchAccount: vi.fn(), pendingWork: vi.fn(async () => ({ ops: 0 })), pendingTotal: () => 0,
}));
vi.mock("@/components/ActivityMismatchPrompt", () => ({
  ActivityPromptProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import AuthGate, {
  applyAccountOnboardingRead, holdLogIntentAcross, isAuthExempt, sessionUserId, signedOutHref,
} from "./AuthGate";
import { currentAccountOrNull } from "@/lib/device/account";
import { __setDepartureDeps } from "@/lib/device/departure";
import { takeHeldLogIntent } from "@/lib/log/held-log-intent";
import { accountDisposition } from "@/lib/profile/onboarding-state";
import { grantAllLocks, newPage } from "@/tests/helpers/new-page";
import { mountRoot } from "@/tests/helpers/coloc/components/_helpers-a";

const reload = vi.fn();
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
beforeEach(async () => {
  await newPage(null); grantAllLocks(); reload.mockReset(); __setDepartureDeps({ reload });
  nav.pathname = "/sign-in"; nav.replace.mockClear(); sb.client = sb.signedOut; localStorage.clear();
});

describe("AuthGate route and session helpers", () => {
  it.each<[string | null, boolean]>([
    ["/sign-in", true], ["/auth/callback", true], ["/privacy", true],
    ["/privacy-settings", false], ["/", false], ["/week", false], [null, false],
  ])("isAuthExempt(%j) -> %s", (p, expected) => { expect(isAuthExempt(p)).toBe(expected); });

  it("exempts /design only in dev with opt-in and renders children on /sign-in", () => {
    try {
      expect(isAuthExempt("/design/meal-cards")).toBe(false);
      vi.stubEnv("NEXT_PUBLIC_DESIGN_GALLERY_OPEN", "1");
      expect([isAuthExempt("/design/meal-cards"), isAuthExempt("/design"), isAuthExempt("/designer")]).toEqual([true, true, false]);
      vi.stubEnv("NODE_ENV", "production");
      expect(isAuthExempt("/design/meal-cards")).toBe(false);
    } finally { vi.unstubAllEnvs(); }
    const markup = renderToStaticMarkup(<AuthGate><p>form</p></AuthGate>);
    expect(markup).toContain("form"); expect(markup).not.toContain("Signed out");
  });

  it.each<[string | null, string | undefined, string]>([
    ["/body", undefined, "/sign-in?next=%2Fbody"], ["/", undefined, "/sign-in"], [null, undefined, "/sign-in"],
    ["/", "?log=voice&slot=meal-2", `/sign-in?next=${encodeURIComponent("/?log=voice&slot=meal-2")}`],
    ["/body", "?d=2026-11-21", `/sign-in?next=${encodeURIComponent("/body?d=2026-11-21")}`],
    ["/", "", "/sign-in"], ["/", "?", "/sign-in"],
  ])("signedOutHref(%j, %j) -> %s", (p, q, out) => { expect(signedOutHref(p, q)).toBe(out); });

  it("holds /log intents only across forced onboarding and validates sessionUserId", () => {
    window.sessionStorage.clear();
    holdLogIntentAcross("/onboarding", "/", "?log=barcode&slot=meal-3&d=2026-11-21");
    expect(takeHeldLogIntent()).toEqual({ mode: "barcode", slot: "meal-3" });
    holdLogIntentAcross(null, "/", "?log=voice");
    holdLogIntentAcross("/", "/onboarding", "?log=voice");
    holdLogIntentAcross("/onboarding", "/", "?d=2026-11-21");
    expect(takeHeldLogIntent()).toBeNull();
    expect(sessionUserId({ user: { id: "user-a" } })).toBe("user-a");
    for (const s of [null, undefined, { user: null }, { user: { id: "" } }, { user: { id: 7 } }]) expect(sessionUserId(s)).toBeNull();
  });

  it("ignores an aborted onboarding read and still applies a later read", async () => {
    type Row = { data: { first_opened_at: string; onboarded_at: null } };
    let resolveFirst!: (v: Row) => void;
    const client = (p: Promise<Row>) => ({ from: () => ({ select: () => ({ maybeSingle: () => p }) }) });
    let applied: string | null = null;
    const set = (row: unknown) => { applied = accountDisposition(row as never ?? null); };
    const ctrl = new AbortController();
    const first = applyAccountOnboardingRead(client(new Promise<Row>((r) => { resolveFirst = r; })), ctrl.signal, set);
    ctrl.abort();
    resolveFirst({ data: { first_opened_at: "2026-09-21T12:00:00.000Z", onboarded_at: null } });
    await first;
    expect(applied).toBeNull();
    await applyAccountOnboardingRead(
      client(Promise.resolve({ data: { first_opened_at: "2026-09-22T12:00:00.000Z", onboarded_at: null } })),
      new AbortController().signal, set,
    );
    expect(applied).toBe("force");
  });
});

describe("<AuthGate> account change reload boundary", () => {
  const COMPLETED = { first_opened_at: "2026-09-19T10:00:00.000Z", onboarded_at: "2026-09-19T10:30:00.000Z" };
  let mounted: ReturnType<typeof mountRoot>;
  beforeEach(() => { nav.pathname = "/"; mounted = mountRoot(); });
  afterEach(() => mounted.unmount());

  it("closes gate on session change to B, binds nothing, and reloads", async () => {
    let announce!: (session: { user: { id: string } } | null) => void;
    sb.client = {
      auth: {
        getSession: async () => ({ data: { session: { user: { id: "user-a" } } } }),
        onAuthStateChange: (h: (e: string, s: unknown) => void) => {
          announce = (s) => h("SIGNED_IN", s); return { data: { subscription: { unsubscribe: () => {} } } };
        },
      },
      from: () => ({ select: () => ({ maybeSingle: () => Promise.resolve({ data: COMPLETED }) }) }),
    };
    await mounted.render(<AuthGate><main data-testid="today">Today</main></AuthGate>); await flush();
    expect(mounted.container.querySelector("[data-testid='today']")).not.toBeNull();
    await act(async () => { announce({ user: { id: "user-b" } }); });
    expect(mounted.container.querySelector("[data-testid='today']")).toBeNull();
    expect(mounted.container.textContent).toContain("Saving changes on this phone");
    expect(currentAccountOrNull()?.userId).not.toBe("user-b");
    await act(async () => { await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1)); });
    expect([currentAccountOrNull(), nav.replace.mock.calls.some((c) => c[0] === "/onboarding")]).toEqual([null, false]);
  });
});

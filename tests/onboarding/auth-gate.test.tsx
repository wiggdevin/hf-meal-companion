// @vitest-environment jsdom
// D1 §1 four-state gate machine + Phase 9 §0.1 device bind/adopt/reload boundary.
import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => { const replace = vi.fn(); return { pathname: "/", replace, router: { replace } }; });
const supa = vi.hoisted(() => ({ client: null as unknown }));
const dev = vi.hoisted(() => ({
  adopt: vi.fn(async (_h: unknown) => ({ copied: 0, heldOps: 0 })),
  pending: vi.fn(async (_id: string): Promise<unknown> => ({ ops: 0 })), reload: vi.fn(),
}));
const auth = vi.hoisted(() => ({
  listener: null as ((event: string, session: unknown) => void) | null,
  signOut: vi.fn(async () => ({ error: null })),
}));

vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname, useRouter: () => nav.router }));
const kept = vi.hoisted(() => ({ user: null as string | null }));
vi.mock("@/lib/device/stored-session", async (load) => ({ ...(await load<object>()), storedSessionUser: () => kept.user }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => supa.client }));
vi.mock("@/lib/sync/settings", () => ({ captureTimeZone: vi.fn(async () => true) }));
vi.mock("@/components/ActivityMismatchPrompt", () => ({
  ActivityPromptProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/device/legacy-adoption", () => ({ adoptLegacyDevice: (h: unknown) => dev.adopt(h) }));
vi.mock("@/lib/device/forget", () => ({
  touchAccount: vi.fn(), pendingWork: (id: string) => dev.pending(id),
  pendingTotal: (w: unknown) => (w === "unknown" ? null : Object.values(w as Record<string, number>).reduce((a, b) => a + b, 0)),
}));

import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import AuthGate, {
  DISPOSITION_CACHE_PREFIX, clearCachedDisposition, dispositionCacheKey, gateRedirect,
  gateView, readCachedDisposition, resolveGate, writeCachedDisposition,
} from "@/components/AuthGate";
import { captureTimeZone } from "@/lib/sync/settings";
import { currentAccountOrNull, isAccountReady, isCurrent, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { __setBootDeps } from "@/lib/device/boot";
import { __setDepartureDeps } from "@/lib/device/departure";
import { addExtra, loadStore } from "@/lib/store";
import { grantAllLocks, newPage } from "@/tests/helpers/new-page";
import { expectContains } from "./_helpers";

const AFTER = "2026-09-21T12:00:00.000Z";
const BEFORE = "2026-09-19T10:00:00.000Z";
const DONE = { first_opened_at: BEFORE, onboarded_at: AFTER };
const CACHE = { disposition: "none" as const, firstOpenedAt: BEFORE, onboardedAt: AFTER };
const USER_A = { user: { id: "user-a" } };
const USER_B = { user: { id: "user-b" } };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
function client(initial: { user: { id: string } } | null, row: Record<string, unknown> | null | "fail", error: Error | null = null) {
  let session = initial;
  return {
    auth: {
      getSession: async () => ({ data: { session }, error }),
      onAuthStateChange: (fn: (event: string, s: unknown) => void) => {
        auth.listener = fn;
        return { data: { subscription: { unsubscribe: () => { auth.listener = null; } } } };
      },
      signOut: async () => { session = null; return auth.signOut(); },
    },
    from: () => ({ select: () => ({
      maybeSingle: async () => row === "fail" ? { data: null, error: new Error("offline") } : { data: row },
    }) }),
  };
}

let box: HTMLDivElement;
const todayEl = () => box.querySelector("[data-testid='today']");
const btn = (label: string) => [...box.querySelectorAll("button")].find((b) => b.textContent === label)!;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const quiet = () => act(async () => { await new Promise((r) => setTimeout(r, 150)); });
const withMounted = async (fn: (markupBefore: string) => Promise<void>) => {
  const root = createRoot(box);
  let markupBefore = "";
  try {
    await act(async () => { root.render(<AuthGate><main data-testid="today">Today</main></AuthGate>); markupBefore = box.innerHTML; });
    await fn(markupBefore);
  } finally { await act(async () => { root.unmount(); }); }
};
const resetPage = async () => {
  await newPage(null);
  __setBootDeps({ reload: dev.reload });
  __setDepartureDeps({ reload: dev.reload });
};

beforeEach(async () => {
  nav.pathname = "/"; nav.replace.mockClear(); vi.mocked(captureTimeZone).mockClear(); kept.user = null;
  await resetPage(); grantAllLocks(); dev.reload.mockReset();
  dev.adopt.mockReset().mockResolvedValue({ copied: 0, heldOps: 0 });
  dev.pending.mockReset().mockResolvedValue({ ops: 0 });
  auth.signOut.mockClear(); auth.listener = null; localStorage.clear();
  box = document.createElement("div"); document.body.append(box);
});
afterEach(() => { box.remove(); vi.restoreAllMocks(); });

describe("gateView, gateRedirect, cache, and resolveGate", () => {
  it.each([
    ["unknown", "/", false, true, false, "shell"], ["unknown", "/onboarding", false, true, false, "shell"],
    ["unknown", "/", true, true, false, "blocked"], ["onboarding", "/onboarding", false, true, false, "children"],
    ["onboarding", "/", false, true, false, "shell"], ["in", "/onboarding", false, true, false, "shell"],
    ["in", "/", false, true, false, "children"], ["out", "/", false, true, false, "signed-out"],
    ["in", "/", false, false, false, "shell"], ["onboarding", "/onboarding", false, false, false, "shell"],
    ["in", "/", false, false, true, "adoption-failed"], ["out", "/", false, false, false, "signed-out"],
  ] as const)("gateView(%s, %s, %s, %s, %s) -> %s", (s, p, b, r, f, out) => { expect(gateView(s, p, b, r, f)).toBe(out); });

  it("handles redirects, per-user cache validation, and resolveGate cache rules", () => {
    expect([
      gateRedirect("onboarding", "/"), gateRedirect("onboarding", "/week"), gateRedirect("onboarding", "/onboarding"),
      gateRedirect("in", "/onboarding"), gateRedirect("in", "/"), gateRedirect("unknown", "/"), gateRedirect("out", "/onboarding"),
    ]).toEqual(["/onboarding", "/onboarding", null, "/", null, null, null]);
    expect(dispositionCacheKey("user-a")).toBe(`${DISPOSITION_CACHE_PREFIX}user-a`);
    writeCachedDisposition("user-a", { disposition: "force", firstOpenedAt: AFTER, onboardedAt: null });
    writeCachedDisposition("user-b", CACHE);
    expect([readCachedDisposition("user-a")?.disposition, readCachedDisposition("user-b")?.disposition]).toEqual(["force", "none"]);
    clearCachedDisposition("user-a");
    expect([readCachedDisposition("user-a"), readCachedDisposition("user-b")?.disposition]).toEqual([null, "none"]);
    localStorage.setItem(dispositionCacheKey("user-a"), JSON.stringify({ disposition: "maybe" }));
    expect(readCachedDisposition("user-a")).toBeNull();

    expect(resolveGate(null, null)).toEqual({
      status: "resolved", disposition: "force", cache: { disposition: "force", firstOpenedAt: null, onboardedAt: null },
    });
    expect(resolveGate({ first_opened_at: AFTER, onboarded_at: AFTER }, null)).toEqual({
      status: "resolved", disposition: "none", cache: { disposition: "none", firstOpenedAt: AFTER, onboardedAt: AFTER },
    });
    expect(resolveGate(undefined, CACHE)).toEqual({ status: "resolved", disposition: "none", cache: null });
    expect(resolveGate(undefined, { disposition: "force", firstOpenedAt: AFTER, onboardedAt: null }))
      .toEqual({ status: "resolved", disposition: "force", cache: null });
    expect(resolveGate(undefined, null)).toEqual({ status: "blocked" });
  });
});

describe("<AuthGate> states", () => {
  it("shows only shell for row-less account, renders /onboarding, handles offline cache, signed-out, and invite", async () => {
    supa.client = client(USER_A, null);
    await withMounted(async (before) => {
      expect(before).not.toContain('data-testid="today"');
      expect(todayEl()).toBeNull();
      expect(box.textContent).toContain("Setting up this device");
      expect(nav.replace).toHaveBeenCalledWith("/onboarding");
      expect(readCachedDisposition("user-a")?.disposition).toBe("force");
      expect(captureTimeZone).toHaveBeenCalled();
    });
    nav.pathname = "/onboarding"; nav.replace.mockClear();
    await withMounted(async () => { expect(todayEl()).not.toBeNull(); expect(nav.replace).not.toHaveBeenCalled(); });

    nav.pathname = "/"; localStorage.clear(); vi.mocked(captureTimeZone).mockClear();
    supa.client = client(USER_A, "fail");
    await withMounted(async () => {
      expect(todayEl()).toBeNull();
      expectContains(box.textContent ?? "", ["Connect once to finish setting up this device", "Retry", "Sign out"]);
      expect(captureTimeZone).not.toHaveBeenCalled();
    });
    writeCachedDisposition("user-b", CACHE);
    await withMounted(async () => {
      expect(todayEl()).toBeNull();
      expect(box.textContent).toContain("Connect once to finish setting up this device");
    });
    writeCachedDisposition("user-a", CACHE);
    await withMounted(async () => { expect(todayEl()).not.toBeNull(); });

    await resetPage(); supa.client = client(null, null);
    await withMounted(async () => { expect(todayEl()).toBeNull(); expect(box.textContent).toContain("Signed out"); });
    await resetPage(); supa.client = client(USER_A, { first_opened_at: BEFORE, onboarded_at: null });
    await withMounted(async () => {
      expect(todayEl()).not.toBeNull(); expect(nav.replace).not.toHaveBeenCalled();
      expect(readCachedDisposition("user-a")?.disposition).toBe("invite");
    });
  });
});

describe("<AuthGate> binds, adopts and readies the account (Phase 9 §0.1)", () => {
  it("readies only after adoption, preserves handle on refresh, and freezes/reloads on switch to B", async () => {
    const adoption = deferred<{ copied: number; heldOps: number }>();
    dev.adopt.mockReturnValue(adoption.promise);
    const ready = vi.fn(); const stop = onAccountReady(ready);
    supa.client = client(USER_A, DONE);
    await withMounted(async () => {
      await flush();
      expect([currentAccountOrNull()?.userId, todayEl(), box.textContent?.includes("Setting up this device")])
        .toEqual(["user-a", null, true]);
      expect(ready).not.toHaveBeenCalled();
      await act(async () => { adoption.resolve({ copied: 0, heldOps: 0 }); }); await flush();
      expect(ready).toHaveBeenCalledWith(expect.objectContaining({ userId: "user-a" }));
      expect(todayEl()).not.toBeNull();
      stop();

      const a = currentAccountOrNull() as AccountHandle;
      await act(async () => { auth.listener?.("TOKEN_REFRESHED", USER_A); }); await flush();
      expect(isCurrent(a)).toBe(true); expect(dev.reload).not.toHaveBeenCalled();

      supa.client = client(USER_B, DONE);
      await act(async () => { auth.listener?.("SIGNED_IN", USER_B); });
      expect([isAccountReady(), todayEl()]).toEqual([false, null]);
      expect(currentAccountOrNull()?.userId).not.toBe("user-b");
      await quiet();
      expect([isCurrent(a), currentAccountOrNull()]).toEqual([false, null]);
      expect(dev.adopt).not.toHaveBeenCalledWith(expect.objectContaining({ userId: "user-b" }));
      expect(dev.reload).toHaveBeenCalledTimes(1); expect(auth.signOut).not.toHaveBeenCalled();
    });
  });

  it("blocks on double adoption failure (Retry reloads), and signs out immediately or with unsynced notice", async () => {
    dev.adopt.mockRejectedValue(new Error("QuotaExceededError"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    supa.client = client(USER_A, DONE);
    await withMounted(async () => {
      await flush();
      expect(dev.adopt).toHaveBeenCalledTimes(2);
      expect(box.textContent).toContain("This phone could not finish the update.");
      expect(todayEl()).toBeNull();
      await act(async () => { btn("Retry").click(); }); await flush();
      expect(dev.reload).toHaveBeenCalledTimes(1); expect(dev.adopt).toHaveBeenCalledTimes(2);
    });

    await resetPage(); dev.reload.mockClear(); dev.pending.mockResolvedValue({ ops: 2, logRecords: 0 });
    await withMounted(async () => {
      await flush();
      await act(async () => { btn("Sign out").click(); }); await flush();
      expect(box.textContent).toContain("2 changes are not synced yet. They stay on this phone and send when you sign in again.");
      expect(box.querySelector('p[role="status"]')?.textContent).toContain("2 changes are not synced yet.");
      expect(auth.signOut).not.toHaveBeenCalled();
      const anyway = btn("Sign out anyway");
      await act(async () => { anyway.click(); anyway.click(); }); await quiet();
      expect(auth.signOut).toHaveBeenCalledTimes(1); expect(dev.reload).toHaveBeenCalledTimes(1);
    });
    await resetPage(); dev.pending.mockResolvedValue({ ops: 0 }); auth.signOut.mockClear(); dev.reload.mockClear();
    supa.client = client(USER_A, DONE);
    await withMounted(async () => {
      await flush();
      await act(async () => { btn("Sign out").click(); }); await quiet();
      expect(auth.signOut).toHaveBeenCalledTimes(1); expect(dev.reload).toHaveBeenCalledTimes(1);
    });
  });

  it("holds reload on storage quota failure, persists cache across A -> B -> A, checks writer lock, and ignores late session", async () => {
    supa.client = client(USER_A, DONE);
    await withMounted(async () => {
      await flush();
      const real = Storage.prototype.setItem;
      const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
        if (k === "smc:u:user-a:store") throw new DOMException("full", "QuotaExceededError");
        return real.call(this, k, v);
      });
      addExtra("2026-09-22", { id: "unsaved", name: "Soup", kcal: 100 } as never);
      supa.client = client(USER_B, DONE);
      await act(async () => { auth.listener?.("SIGNED_IN", USER_B); }); await quiet();
      expect(box.textContent).toContain("Changes on this phone could not be saved yet.");
      expect([todayEl(), currentAccountOrNull()]).toEqual([null, null]);
      expect(dev.reload).not.toHaveBeenCalled();
      full.mockRestore();
      await act(async () => { btn("Retry").click(); }); await quiet();
      expect(dev.reload).toHaveBeenCalledTimes(1);
      expect(JSON.parse(localStorage.getItem("smc:u:user-a:store")!).days["2026-09-22"].extras[0].id).toBe("unsaved");
    });

    await resetPage(); localStorage.clear(); dev.reload.mockClear(); supa.client = client(USER_A, DONE);
    await withMounted(async () => {
      await flush();
      addExtra("2026-09-22", { id: "a-meal", name: "Soup", kcal: 100 } as never);
      supa.client = client(USER_B, DONE);
      await act(async () => { auth.listener?.("SIGNED_IN", USER_B); }); await quiet();
      expect(dev.reload).toHaveBeenCalledTimes(1);
    });
    await resetPage(); supa.client = client(USER_A, "fail");
    await withMounted(async () => {
      await flush();
      expect(todayEl()).not.toBeNull();
      expect(loadStore().days["2026-09-22"]?.extras?.map((e) => e.id)).toEqual(["a-meal"]);
    });

    await resetPage(); localStorage.clear(); vi.mocked(captureTimeZone).mockClear();
    Object.defineProperty(navigator, "locks", {
      value: { request: async (_n: string, _o: unknown, cb: (l: unknown) => unknown) => cb(null) }, configurable: true,
    });
    try {
      supa.client = client(USER_A, DONE);
      await withMounted(async () => {
        await flush();
        expect(box.textContent).toContain("JADOS is open in another tab.");
        expect(todayEl()).toBeNull();
        expect(localStorage.getItem("meal-companion:onboarding-disposition:user-a")).toBeNull();
        expect(Object.keys(localStorage).filter((k) => k.startsWith("smc:u:"))).toEqual([]);
        expect(captureTimeZone).not.toHaveBeenCalled();
      });
    } finally { grantAllLocks(); }

    await resetPage(); localStorage.clear(); dev.reload.mockClear();
    const late = deferred<{ data: { session: { user: { id: string } } | null } }>();
    const base = client(null, DONE); let calls = 0;
    const getSession = () => (calls++ === 0
      ? late.promise : Promise.resolve({ data: { session: USER_B } }));
    supa.client = { ...base, auth: { ...base.auth, getSession } };
    await withMounted(async () => {
      await act(async () => { auth.listener?.("SIGNED_IN", USER_B); }); await flush();
      expect(currentAccountOrNull()?.userId).toBe("user-b");
      await act(async () => { late.resolve({ data: { session: USER_A } }); }); await flush();
      expect(currentAccountOrNull()?.userId).toBe("user-b");
      expect(dev.reload).not.toHaveBeenCalled();
      expect(localStorage.getItem("meal-companion:onboarding-disposition:user-a")).toBeNull();
    });
  });
});

describe("<AuthGate> with a sign-in it could not refresh", () => {
  const online = (value: boolean) => vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
  const LOST = new AuthRetryableFetchError("Failed to fetch", 0);
  const REFUSED = new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found");

  it("stays closed when the server refused the refresh, though the sign-in is still stored", async () => {
    kept.user = "user-a"; writeCachedDisposition("user-a", CACHE);
    supa.client = client(null, null, new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found"));
    await withMounted(async () => {
      await flush(); expect(todayEl()).toBeNull(); expect(box.textContent).toContain("Sign in");
      await act(async () => { auth.listener?.("INITIAL_SESSION", null); }); await flush();
      expect(todayEl()).toBeNull(); expect(currentAccountOrNull()).toBeNull();
    });
  });

  it("does not reopen a refused sign-in when the network drops afterwards", async () => {
    kept.user = "user-a"; writeCachedDisposition("user-a", CACHE);
    supa.client = client(null, null, new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found"));
    await withMounted(async () => {
      await flush(); online(false);
      await act(async () => { auth.listener?.("INITIAL_SESSION", null); }); await flush();
      expect(todayEl()).toBeNull(); expect(currentAccountOrNull()).toBeNull();
    });
  });

  it("closes on a refusal that arrives after the network dropped and an event came in between", async () => {
    online(true); kept.user = "user-a"; writeCachedDisposition("user-a", CACHE);
    const late = deferred<{ data: { session: null }; error: Error }>(), base = client(null, "fail");
    supa.client = { ...base, auth: { ...base.auth, getSession: () => late.promise } };
    await withMounted(async () => {
      online(false); await act(async () => { auth.listener?.("INITIAL_SESSION", null); }); await flush();
      expect(todayEl()).not.toBeNull();
      await act(async () => { late.resolve({ data: { session: null }, error: REFUSED }); }); await quiet();
      expect(todayEl()).toBeNull();
    });
  });

  it("keeps a new sign-in when the old one's refusal arrives late, also offline", async () => {
    online(true); kept.user = "user-a"; writeCachedDisposition("user-a", CACHE);
    const late = deferred<{ data: { session: null }; error: Error }>(), base = client(null, "fail");
    supa.client = { ...base, auth: { ...base.auth, getSession: () => late.promise } };
    await withMounted(async () => {
      await act(async () => { auth.listener?.("SIGNED_IN", USER_A); }); await flush();
      await act(async () => { late.resolve({ data: { session: null }, error: REFUSED }); }); await flush();
      online(false); await act(async () => { auth.listener?.("INITIAL_SESSION", null); }); await quiet();
      expect(todayEl()).not.toBeNull(); expect(dev.reload).not.toHaveBeenCalled();
    });
  });

  it("does not open an account that signed in while the question about another one was out", async () => {
    online(true); kept.user = "user-a"; writeCachedDisposition("user-b", CACHE);
    const late = deferred<{ data: { session: null }; error: Error }>(), base = client(null, "fail");
    supa.client = { ...base, auth: { ...base.auth, getSession: () => late.promise } };
    await withMounted(async () => {
      kept.user = "user-b"; await act(async () => { late.resolve({ data: { session: null }, error: LOST }); }); await flush();
      expect(currentAccountOrNull()).toBeNull(); expect(todayEl()).toBeNull();
    });
  });

  it("offers Retry when the sign-in could not be read at all", async () => {
    online(true); const base = client(null, "fail");
    supa.client = { ...base, auth: { ...base.auth, getSession: () => Promise.reject(new Error("storage blocked")) } };
    await withMounted(async () => { await flush(); expect(box.textContent).toContain("Retry"); expect(todayEl()).toBeNull(); });
  });

  it("opens at once offline, before the auth client has answered", async () => {
    online(false); kept.user = "user-a"; writeCachedDisposition("user-a", CACHE);
    const silent = client(null, "fail"), never = () => new Promise<never>(() => {});
    silent.auth.getSession = never; silent.from = () => ({ select: () => ({ maybeSingle: never }) }); supa.client = silent;
    await withMounted(async () => { await flush(); expect(todayEl()).not.toBeNull(); });
  });

  it("stays signed in on a null session, and leaves on a real sign-out", async () => {
    kept.user = "user-a"; writeCachedDisposition("user-a", CACHE); supa.client = client(null, "fail", LOST);
    await withMounted(async () => {
      await flush(); expect(todayEl()).not.toBeNull();
      await act(async () => { auth.listener?.("INITIAL_SESSION", null); }); await flush();
      expect(todayEl()).not.toBeNull(); expect(dev.reload).not.toHaveBeenCalled();
      await act(async () => { auth.listener?.("SIGNED_OUT", null); }); await quiet();
      expect(todayEl()).toBeNull(); expect(dev.reload).toHaveBeenCalled();
    });
  });

  it("does not send anyone to onboarding on an empty answer the server gave without a session", async () => {
    kept.user = "user-a"; supa.client = client(null, null, LOST);
    await withMounted(async () => {
      await flush(); expect(nav.replace).not.toHaveBeenCalled(); expect(readCachedDisposition("user-a")).toBeNull();
      expect(box.textContent).toContain("Connect once to finish setting up this device");
    });
    writeCachedDisposition("user-a", CACHE); await resetPage(); supa.client = client(null, null, LOST);
    await withMounted(async () => { await flush(); expect(todayEl()).not.toBeNull(); expect(readCachedDisposition("user-a")?.disposition).toBe("none"); });
  });
});

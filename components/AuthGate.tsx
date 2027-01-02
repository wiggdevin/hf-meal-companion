"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { usePathname, useRouter } from "next/navigation";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { holdLogIntent } from "@/lib/log/held-log-intent";
import { parseLogIntent } from "@/lib/log/log-intent";
import { withFragment } from "@/lib/return-fragment";
import { holdClub } from "@/lib/social/held-club";
import { codeInHash } from "@/lib/shopping/list-people";
import { holdInvite } from "@/lib/training/held-invite";
import { withoutInvite } from "@/lib/training/limits";
import { browserClient } from "@/lib/supabase/client";
import { captureTimeZone } from "@/lib/sync/settings";
import { currentAccountOrNull, onAccountReady, SESSION_CHECK_EVENT } from "@/lib/device/account";
import { applySessionAccount, bootPhase, documentAccountId, onAccountMismatch, onBootPhase, retryBoot, useHere, watchTabSignals, type BootPhase } from "@/lib/device/boot";
import { departurePhase, onDeparturePhase, retryDeparture, type DeparturePhase } from "@/lib/device/departure";
import { signOutHere, signOutNotice } from "@/lib/device/sign-out";
import { storedSessionGone, storedSessionUser } from "@/lib/device/stored-session";
import { ActivityPromptProvider } from "@/components/ActivityMismatchPrompt";
import Button from "@/components/ui/Button";
import { designGalleryOpen } from "@/app/design/gallery-access";
import { GateShell, OtherTabCard, SignedOutCard, UnsavedChangesCard } from "@/components/GateShell";
import { accountDisposition, readAccountOnboardingRow, type AccountOnboardingClient, type OnboardingDisposition, type ServerOnboardingRow } from "@/lib/profile/onboarding-state";

export type Gate = "unknown" | "out" | "onboarding" | "in";
type GateView = "shell" | "blocked" | "signed-out" | "children" | "adoption-failed";
type CachedDisposition = { disposition: OnboardingDisposition; firstOpenedAt: string | null; onboardedAt: string | null };
type GateResolution = { status: "resolved"; disposition: OnboardingDisposition; cache: CachedDisposition | null } | { status: "blocked" };
type WebStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type SessionLike = { user?: { id?: unknown } | null } | null | undefined;

export const DISPOSITION_CACHE_PREFIX = "meal-companion:onboarding-disposition:";
const AUTH_EXEMPT_PATHS = ["/sign-in", "/auth/", "/privacy", "/pricing", "/refunds"];
const DISPOSITIONS: readonly OnboardingDisposition[] = ["force", "invite", "none"];
const storageOr = (s?: WebStorage | null): WebStorage | null => s !== undefined ? s : typeof localStorage === "undefined" ? null : localStorage;
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

export const isAuthExempt = (pathname: string | null): boolean =>
  Boolean(pathname) && (designGalleryOpen(pathname!) || AUTH_EXEMPT_PATHS.some((p) => (p.endsWith("/") ? pathname!.startsWith(p) : pathname === p)));
export function signedOutHref(pathname: string | null, search = "", fragment = ""): string {
  if (!pathname) return "/sign-in";
  const query = search && search !== "?" ? (search.startsWith("?") ? search : `?${search}`) : "";
  const target = withFragment(`${pathname}${query}`, fragment);
  return target === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(target)}`;
}
export const dispositionCacheKey = (userId: string) => `${DISPOSITION_CACHE_PREFIX}${userId}`;
export const gateForDisposition = (d: OnboardingDisposition): Gate => (d === "force" ? "onboarding" : "in");
export const sessionUserId = (s: SessionLike): string | null => (typeof s?.user?.id === "string" && s.user.id !== "" ? s.user.id : null);

export function readCachedDisposition(userId: string, storage?: WebStorage | null): CachedDisposition | null {
  try {
    const raw = storageOr(storage)?.getItem(dispositionCacheKey(userId));
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<CachedDisposition>;
    return DISPOSITIONS.includes(p.disposition as OnboardingDisposition)
      ? { disposition: p.disposition as OnboardingDisposition, firstOpenedAt: strOrNull(p.firstOpenedAt), onboardedAt: strOrNull(p.onboardedAt) } : null;
  } catch { return null; }
}
export function writeCachedDisposition(userId: string, value: CachedDisposition, storage?: WebStorage | null): void {
  try { storageOr(storage)?.setItem(dispositionCacheKey(userId), JSON.stringify(value)); } catch {}
}
export function clearCachedDisposition(userId: string, storage?: WebStorage | null): void {
  try { storageOr(storage)?.removeItem(dispositionCacheKey(userId)); } catch {}
}

export function resolveGate(serverRow: ServerOnboardingRow | null | undefined, cached: CachedDisposition | null): GateResolution {
  if (serverRow === undefined) return cached === null ? { status: "blocked" } : { status: "resolved", disposition: cached.disposition, cache: null };
  const disposition = accountDisposition(serverRow);
  return { status: "resolved", disposition, cache: { disposition, firstOpenedAt: strOrNull(serverRow?.first_opened_at), onboardedAt: strOrNull(serverRow?.onboarded_at) } };
}
export function gateView(gate: Gate, pathname: string | null, blocked: boolean, ready: boolean, adoptionFailed = false): GateView {
  if (gate === "out") return "signed-out";
  if (adoptionFailed) return "adoption-failed";
  if (gate === "unknown") return blocked ? "blocked" : "shell";
  if (!ready) return "shell";
  return gate === "onboarding" ? (pathname === "/onboarding" ? "children" : "shell") : pathname === "/onboarding" ? "shell" : "children";
}
export const gateRedirect = (gate: Gate, pathname: string | null): "/onboarding" | "/" | null =>
  !pathname ? null : gate === "onboarding" ? (pathname === "/onboarding" ? null : "/onboarding") : gate === "in" ? (pathname === "/onboarding" ? "/" : null) : null;
export function holdLogIntentAcross(destination: string | null, pathname: string | null, search: string): void {
  if (destination !== "/onboarding") return;
  const intent = parseLogIntent(search, pathname ?? "/"); if (intent) holdLogIntent(intent);
}
export async function applyAccountOnboardingRead(
  client: AccountOnboardingClient, signal: AbortSignal,
  apply: (serverRow: ServerOnboardingRow | null | undefined) => void, expectedUserId?: string,
): Promise<void> {
  const row = await readAccountOnboardingRow(client, expectedUserId);
  if (!signal.aborted) apply(row);
}

function whenReady(userId: string, fn: () => void) {
  let done = false; let off: (() => void) | null = null;
  off = onAccountReady((h) => { if (!done && h.userId === userId) { done = true; off?.(); fn(); } });
  if (done) off();
}

/** Its sign-in link holds the whole address. The address itself, and so the history, does not keep a coach's code, which works once:
 *  `openedRef` has it for a sign-in that arrives on this page, which keeps it for that account, until the page is left. */
function SignedOut({ pathname, openedRef }: { pathname: string | null; openedRef: RefObject<string | null> }) {
  const [href, setHref] = useState(() => signedOutHref(pathname, window.location.search, window.location.hash));
  useEffect(() => {
    const full = window.location.href, bare = withoutInvite(full);
    if (bare !== full) { openedRef.current = window.location.search; window.history.replaceState(window.history.state, "", bare); }
    else if (openedRef.current === null) return; // Not the second run of this effect (Strict Mode), which finds the address bare.
    const left = () => { openedRef.current = null; setHref(withoutInvite); };
    window.addEventListener("pagehide", left);
    return () => window.removeEventListener("pagehide", left);
  }, [openedRef]);
  return <SignedOutCard href={href} />;
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const pathname = usePathname(), router = useRouter(), exempt = isAuthExempt(pathname);
  const [state, setState] = useState<{ gate: Gate; blocked: boolean; attempt: number; notice: string | null; signingOut: boolean }>({
    gate: "unknown", blocked: false, attempt: 0, notice: null, signingOut: false,
  });
  const boot = useSyncExternalStore<BootPhase>(onBootPhase, bootPhase, () => "idle");
  const departure = useSyncExternalStore<DeparturePhase>(onDeparturePhase, departurePhase, () => "none");
  const account = useRef<{ userId: string | null; disposition: OnboardingDisposition | null }>({ userId: null, disposition: null });
  /** The stored sign-in the server refused. The auth client can keep it for a minute; it must not open the app meanwhile. */
  const refused = useRef<string | null>(null);
  const openedRef = useRef<string | null>(null);

  useEffect(() => watchTabSignals(), []);
  useEffect(() => {
    let alive = true, turn = 0, signIns = 0; let read: AbortController | null = null;
    const supabase = browserClient();
    const dropRead = () => { read?.abort(); read = null; account.current = { userId: null, disposition: null }; };
    const settle = (disposition: OnboardingDisposition) => {
      if (!alive) return;
      account.current.disposition = disposition;
      const next = gateForDisposition(disposition);
      setState((s) => (s.blocked === false && s.gate === next ? s : { ...s, blocked: false, gate: next }));
      const dest = gateRedirect(next, pathname);
      holdLogIntentAcross(dest, pathname, window.location.search);
      const opened = openedRef.current; openedRef.current = null;
      if (pathname === "/train" && (opened || dest === "/onboarding")) holdInvite(currentAccountOrNull(), new URLSearchParams(opened ?? window.location.search).get("coach"));
      if (pathname === "/community" && dest === "/onboarding") holdClub(currentAccountOrNull(), window.location.search);
      if (pathname === "/shop" && dest === "/onboarding") holdInvite(currentAccountOrNull(), codeInHash(window.location.hash), Date.now(), "list");
      if (dest) router.replace(dest);
    };
    const offline = () => navigator.onLine === false;
    const usable = () => { const id = storedSessionUser(); return id === refused.current ? null : id; };
    const applyUser = (userId: string | null, live: boolean) => {
      if (!alive) return;
      if (exempt) { if (documentAccountId() !== null) applySessionAccount(userId); return; }
      // News of a live sign-in can be old: another tab may have signed out since.
      const outcome = applySessionAccount(userId, () => (live ? !storedSessionGone(userId) : storedSessionUser() === userId));
      if (outcome === "departing") { dropRead(); return; }
      if (outcome === "signed-out" || userId === null) { dropRead(); setState((s) => (s.gate === "out" ? s : { ...s, gate: "out" })); return; }
      const known = account.current.userId === userId ? account.current.disposition : null;
      account.current.userId = userId;
      if (known !== null && known !== "force") { settle(known); return; }
      const cached = offline() ? readCachedDisposition(userId) : null;
      if (cached !== null) settle(cached.disposition);
      const controller = new AbortController(); read?.abort(); read = controller;
      void applyAccountOnboardingRead(supabase as unknown as AccountOnboardingClient, controller.signal, (row) => {
        if (read === controller) read = null;
        if (!alive || account.current.userId !== userId) return;
        // Without a live session the server shows no row to anyone, so "no row" says nothing about this account.
        const res = resolveGate(row === null && !live ? undefined : row, readCachedDisposition(userId));
        if (res.status === "blocked") { account.current.disposition = null; setState((s) => (s.gate === "unknown" && s.blocked ? s : { ...s, gate: "unknown", blocked: true })); return; }
        const cache = res.cache;
        if (cache !== null) whenReady(userId, () => {
          writeCachedDisposition(userId, cache);
          const h = currentAccountOrNull(); if (h?.userId === userId) void captureTimeZone(h).catch(() => {});
        });
        settle(res.disposition);
      }, userId);
    };
    // An expired sign-in that could not be refreshed also gives "no session". Only the error tells a lost network, where
    // the stored sign-in still counts, from a refused refresh, where it does not.
    const ask = (mine: number) => {
      const held = storedSessionUser(), before = signIns;
      return supabase.auth.getSession().then(({ data, error }) => {
        if (!alive) return;
        const userId = sessionUserId(data.session), lost = isAuthRetryableFetchError(error);
        // A refusal counts though an event came in between, unless someone has signed in since it was asked.
        const over = userId === null && Boolean(error) && !lost && before === signIns;
        if (over) refused.current = held;
        if (mine !== turn && !(over && storedSessionUser() === held)) return;
        // The answer is about the sign-in that was stored when it was asked for, not one that replaced it since.
        applyUser(userId ?? (lost && storedSessionUser() === held ? held : null), userId !== null);
      }).catch(() => { if (alive && mine === turn) setState((s) => (s.gate === "unknown" ? { ...s, blocked: true } : s)); });
    };
    const applyEvent = (session: SessionLike, event: string) => {
      const mine = turn += 1, userId = sessionUserId(session), kept = userId === null && event !== "SIGNED_OUT" ? usable() : null;
      if (userId !== null) { refused.current = null; signIns += 1; }
      if (kept === null) applyUser(userId, userId !== null);
      else if (offline()) applyUser(kept, false);
      else void ask(mine); // Events carry no error.
    };
    // Offline, the auth client retries for many seconds before it answers. Open with the stored sign-in meanwhile.
    const known = offline() ? usable() : null;
    if (known !== null) applyUser(known, false);
    void ask(turn);
    const { data } = supabase.auth.onAuthStateChange((event, session) => applyEvent(session, event));
    const recheck = () => onAccountMismatch();
    window.addEventListener(SESSION_CHECK_EVENT, recheck);
    return () => { alive = false; read?.abort(); data.subscription.unsubscribe(); window.removeEventListener(SESSION_CHECK_EVENT, recheck); };
  }, [exempt, pathname, router, state.attempt]);

  if (departure === "blocked") return <UnsavedChangesCard onRetry={() => void retryDeparture()} />;
  if (departure === "leaving") return <GateShell body="Saving changes on this phone…" />;
  if (exempt) return <>{children}</>;
  if (boot === "elsewhere" || boot === "waiting") return <OtherTabCard waiting={boot === "waiting"} onUseHere={useHere} />;

  const view = gateView(state.gate, pathname, state.blocked, boot === "ready", boot === "failed");
  if (view === "children") return <ActivityPromptProvider>{children}</ActivityPromptProvider>;
  if (view === "signed-out") return <SignedOut key={pathname} pathname={pathname} openedRef={openedRef} />;
  if (view === "blocked" || view === "adoption-failed") {
    const retry = () => (view === "adoption-failed" ? retryBoot() : setState((s) => ({ ...s, blocked: false, attempt: s.attempt + 1 })));
    const signOut = async () => {
      if (state.signingOut) return;
      const h = currentAccountOrNull(); if (h === null) return;
      setState((s) => ({ ...s, signingOut: true }));
      try {
        if (state.notice === null) { const text = await signOutNotice(h.userId); if (text !== null) { setState((s) => ({ ...s, notice: text })); return; } }
        await signOutHere(browserClient().auth, h.userId);
      } finally { setState((s) => ({ ...s, signingOut: false })); }
    };
    return (
      <GateShell body={view === "adoption-failed" ? "This phone could not finish the update." : "Connect once to finish setting up this device"}>
        {state.notice && <p role="status" className="m-0 text-caption font-normal text-graphite">{state.notice}</p>}
        <div className="mt-2 flex flex-col gap-2">
          <Button variant="primary" size="lg" block onClick={retry}>Retry</Button>
          <Button variant="tertiary" block disabled={state.signingOut} aria-busy={state.signingOut || undefined}
            onClick={() => void signOut()}>{state.notice ? "Sign out anyway" : "Sign out"}</Button>
        </div>
      </GateShell>
    );
  }
  return <GateShell body="Setting up this device…" />;
}

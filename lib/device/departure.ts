// Reload-boundary account departure: close -> wait for quiet -> freeze & unbind -> settle -> sign out & reload.
import { accountActivity, closeAccount, currentAccountOrNull, unbindAccount } from "./account";
import { announce } from "./tab-signal";
import { writerFenceOk } from "./writer-lock";
import { giveUpAddress, leaveServer } from "@/lib/reminders/this-phone";
import { freezeStore, unsavedStoreFor, writeDepartingStore } from "@/lib/store";
import { settleAccountDb } from "@/lib/sync/idb";
import { withoutInvite } from "@/lib/training/limits";
import type { Store } from "@/lib/types";

const [QUIET_BUDGET_MS, SETTLE_BUDGET_MS, QUIET_PAUSE_MS] = [3_000, 5_000, 30];
export type DeparturePhase = "none" | "leaving" | "blocked";
type SignOut = () => Promise<void | "another-account">;
type Departing = { userId: string | null; frozen: boolean; store: Store | null; signOut: SignOut | null; reloadTo: string | null };
type DepartureDeps = { reload?: () => void; quietMs?: number; settleMs?: number };

let departing: Departing | null = null;
let phase: DeparturePhase = "none";
let running: Promise<DeparturePhase> | null = null;
let deps: DepartureDeps = {};
const listeners = new Set<(p: DeparturePhase) => void>();

const setPhase = (next: DeparturePhase) => { phase = next; for (const fn of [...listeners]) fn(next); };
const within = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e: unknown) => { clearTimeout(timer); reject(e); });
  });

export const departurePhase = (): DeparturePhase => phase;
export const isDeparting = (): boolean => departing !== null;
export function onDeparturePhase(fn: (p: DeparturePhase) => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }

/** Falls back to "/" when SW cache lacks the current route so offline reloads always land cleanly. A coach's code is not loaded again. */
export async function reloadTarget(href: string, match: ((url: string) => Promise<unknown>) | null): Promise<string> {
  const target = withoutInvite(href);
  if (!match) return target;
  try { return (await match(target)) ? target : "/"; } catch { return "/"; }
}
const defaultReload = () => {
  const match = typeof caches === "undefined" ? null : (url: string) => caches.match(url);
  void reloadTarget(window.location.href, match).then((target) => window.location.replace(target));
};

function persistStore(d: Departing): void {
  if (d.userId === null || d.store === null) return;
  if (!writerFenceOk()) { console.warn("This tab is no longer the writer; its unsaved change is not written."); d.store = null; return; }
  if (writeDepartingStore(d.userId, d.store) || writeDepartingStore(d.userId, d.store)) { d.store = null; return; }
  throw new Error("store_not_persisted");
}

async function waitForQuiet(userId: string): Promise<void> {
  const deadline = Date.now() + (deps.quietMs ?? QUIET_BUDGET_MS);
  let seen = -1;
  while (Date.now() < deadline) {
    const now = accountActivity();
    if (now === seen) return;
    seen = now;
    await within(settleAccountDb(userId), Math.max(0, deadline - Date.now())).catch(() => {});
    await new Promise((r) => setTimeout(r, QUIET_PAUSE_MS));
  }
}

function freeze(d: Departing): void {
  if (d.frozen) return;
  d.store = d.userId === null ? null : unsavedStoreFor(d.userId);
  freezeStore();
  unbindAccount();
  d.frozen = true;
}

const clearPhoneReminders = () => { try { window.jadasNative?.clearMealReminders?.({ request: "sign-out", account: "" }); } catch { /* ignore */ } };

async function settle(): Promise<DeparturePhase> {
  const d = departing as Departing;
  if (!d.frozen && d.userId !== null) await waitForQuiet(d.userId);
  freeze(d);
  try {
    persistStore(d);
    if (d.userId !== null) await within(settleAccountDb(d.userId, { close: true }), deps.settleMs ?? SETTLE_BUDGET_MS);
    if (d.signOut && d.userId !== null) await leaveServer(d.userId);
    if (d.signOut && (await d.signOut()) !== "another-account") { clearPhoneReminders(); await giveUpAddress(); }
  } catch { setPhase("blocked"); return "blocked"; }
  const target = d.reloadTo;
  (deps.reload ?? (target === null ? defaultReload : () => window.location.replace(target)))();
  return "leaving";
}

export function beginDeparture(opts: { signOut?: SignOut; announce?: boolean; reloadTo?: string } = {}): Promise<DeparturePhase> {
  if (departing === null) {
    const bound = currentAccountOrNull();
    departing = { userId: bound?.userId ?? null, frozen: false, store: null, signOut: opts.signOut ?? null, reloadTo: opts.reloadTo ?? null };
    closeAccount();
    setPhase("leaving");
    if (bound && opts.announce) announce({ type: "leaving", userId: bound.userId });
  }
  if (phase === "blocked") return Promise.resolve("blocked");
  running ??= settle().finally(() => { running = null; });
  return running;
}

export function retryDeparture(): Promise<DeparturePhase> {
  if (departing === null) return Promise.resolve(phase);
  if (running) return running;
  setPhase("leaving");
  running = settle().finally(() => { running = null; });
  return running;
}
export function __setDepartureDeps(next: DepartureDeps): void { deps = next; }
export function __resetDeparture(): void { departing = null; phase = "none"; running = null; deps = {}; listeners.clear(); }

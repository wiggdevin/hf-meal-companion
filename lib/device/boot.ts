// Cold-start single-account boot: session -> bind -> claim writer lock -> adopt legacy -> ready.
import { AccountChanged, bindAccount, isAccountClosing, isCurrent, markAccountReady, type AccountHandle } from "./account";
import { beginDeparture, isDeparting } from "./departure";
import { touchAccount } from "./forget";
import { adoptLegacyDevice } from "./legacy-adoption";
import { announce, onTabSignal, type TabSignal } from "./tab-signal";
import { claimWriter } from "./writer-lock";

export type BootPhase = "idle" | "binding" | "elsewhere" | "waiting" | "ready" | "failed";
const ADOPTION_TRIES = 2;
type BootDeps = { claim?: typeof claimWriter; reload?: () => void };

let documentAccount: string | null = null;
let handle: AccountHandle | null = null;
let writer = false;
let phase: BootPhase = "idle";
let deps: BootDeps = {};
const listeners = new Set<(p: BootPhase) => void>();

const setPhase = (next: BootPhase) => { phase = next; for (const fn of [...listeners]) fn(next); };
export const bootPhase = (): BootPhase => phase;
export const documentAccountId = (): string | null => documentAccount;
export function onBootPhase(fn: (p: BootPhase) => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }

export function applySessionAccount(userId: string | null): "bound" | "signed-out" | "departing" {
  if (isDeparting()) return "departing";
  if (documentAccount !== null) {
    if (userId === documentAccount) return "bound";
    void beginDeparture({ announce: true });
    return "departing";
  }
  if (userId === null) return "signed-out";
  documentAccount = userId;
  handle = bindAccount(userId);
  touchAccount(userId);
  void claimThenAdopt(handle, false);
  return "bound";
}

async function claimThenAdopt(h: AccountHandle, wait: boolean): Promise<void> {
  setPhase(wait ? "waiting" : "binding");
  const claim = await (deps.claim ?? claimWriter)(h.userId, { wait, onLost: () => { void beginDeparture(); } });
  if (!isCurrent(h)) return;
  if (claim === "elsewhere") { setPhase("elsewhere"); return; }
  writer = true;
  if (typeof indexedDB !== "undefined") {
    let adopted = false;
    for (let i = 0; i < ADOPTION_TRIES && !adopted; i += 1) {
      try { await adoptLegacyDevice(h); adopted = true; }
      catch (e) {
        if (e instanceof AccountChanged || !isCurrent(h)) return;
        console.warn("Legacy adoption failed", e instanceof Error ? e.name : "unknown");
      }
    }
    if (!adopted) { if (isCurrent(h)) setPhase("failed"); return; }
  }
  if (!isCurrent(h) || isAccountClosing()) return;
  markAccountReady(h);
  setPhase("ready");
}

export function useHere(): void {
  if (phase !== "elsewhere" || !handle || !isCurrent(handle)) return;
  announce({ type: "handover", userId: handle.userId });
  void claimThenAdopt(handle, true);
}
export const retryBoot = (): void => { (deps.reload ?? (() => window.location.reload()))(); };
export function watchTabSignals(): () => void {
  return onTabSignal((signal: TabSignal) => {
    if (documentAccount === null || signal.userId !== documentAccount) return;
    if (signal.type === "leaving" || (signal.type === "handover" && writer)) void beginDeparture();
  });
}
export function onAccountMismatch(): void { if (documentAccount !== null) void beginDeparture({ announce: true }); }
export function __setBootDeps(next: BootDeps): void { deps = next; }
export function __resetBoot(): void { documentAccount = null; handle = null; writer = false; phase = "idle"; deps = {}; listeners.clear(); }

"use client";
/** Synced per-account companion visibility state with serialized outbox writes. */
import { useSyncExternalStore } from "react";
import { assertCurrent, currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { COMPANIONS_HIDDEN_CAP, companionKeysOf, storedCompanionKeysOf, type MascotKey } from "@/lib/profile/mascot";
import { loadStore, saveStoreFor } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { announceQueued, mutateUserSettings, USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { opKind, SETTINGS_ENTITY } from "@/lib/sync/settings-intents";

export const COMPANION_VISIBILITY_EVENT = "companion-visibility-changed";
const NONE: readonly MascotKey[] = [];
export const hiddenCompanions = (settings: { companionsHidden?: readonly unknown[] | null }): MascotKey[] => companionKeysOf(settings.companionsHidden ?? []);
export const withCompanionShown = (hidden: readonly string[], key: MascotKey, shown: boolean): string[] => {
  const rest = hidden.filter((k) => k !== key);
  return shown ? rest : [...rest, key];
};

let cached: MascotKey[] | null = null;
const snapshot = () => (cached ??= hiddenCompanions(loadStore().settings));
function subscribe(onChange: () => void): () => void {
  cached = null;
  const fresh = () => { cached = null; onChange(); };
  window.addEventListener(SYNCED_EVENT, fresh); window.addEventListener(COMPANION_VISIBILITY_EVENT, fresh);
  return () => { window.removeEventListener(SYNCED_EVENT, fresh); window.removeEventListener(COMPANION_VISIBILITY_EVENT, fresh); };
}

export const useCompanionShown = (key: MascotKey) => useSyncExternalStore(subscribe, () => !snapshot().includes(key), () => true);
export const useHiddenCompanions = (): readonly MascotKey[] => useSyncExternalStore(subscribe, snapshot, () => NONE);

let queue: Promise<unknown> = Promise.resolve();
export function enqueueCompanionWrite<T>(task: () => Promise<T>): Promise<T> { const run = queue.catch(() => {}).then(task); queue = run; return run; }

function saveHidden(h: AccountHandle, change: (hidden: string[]) => string[]): void {
  const store = loadStore();
  saveStoreFor(h, { ...store, settings: { ...store.settings, companionsHidden: storedCompanionKeysOf(change(storedCompanionKeysOf(store.settings.companionsHidden))) } }, { silent: true });
  window.dispatchEvent(new Event(COMPANION_VISIBILITY_EVENT));
}

export class CompanionsHiddenFull extends Error { constructor() { super("companions_hidden_full"); this.name = "CompanionsHiddenFull"; } }

export async function writeCompanionShown(h: AccountHandle, key: MascotKey, shown: boolean): Promise<void> {
  await mutateUserSettings(h, (row) => {
    const rev = typeof row.rev === "number" ? row.rev : null;
    const { rev: _r, user_id: _u, ...stored } = row;
    void _r; void _u;
    const next = withCompanionShown(storedCompanionKeysOf(row.companions_hidden), key, shown);
    if (next.length > COMPANIONS_HIDDEN_CAP) throw new CompanionsHiddenFull();
    const payload = { ...stored, companions_hidden: next };
    return { row: { ...row, ...payload }, op: { op_id: crypto.randomUUID(), entity: SETTINGS_ENTITY, entity_id: USER_SETTINGS_KEY, kind: opKind(rev), base_rev: rev, payload, client_ts: new Date().toISOString() }, result: undefined };
  });
  announceQueued();
}

export async function setCompanionShown(key: MascotKey, shown: boolean, deps: { h?: AccountHandle | null; write?: typeof writeCompanionShown } = {}): Promise<void> {
  const h = deps.h === undefined ? currentAccountOrNull() : deps.h;
  if (!h) throw new Error("No account is signed in.");
  assertCurrent(h);
  const before = !storedCompanionKeysOf(loadStore().settings.companionsHidden).includes(key);
  saveHidden(h, (hidden) => withCompanionShown(hidden, key, shown));
  await enqueueCompanionWrite(async () => {
    try { assertCurrent(h); await (deps.write ?? writeCompanionShown)(h, key, shown); }
    catch (error) { try { assertCurrent(h); saveHidden(h, (hidden) => withCompanionShown(hidden, key, before)); } catch { /* switched */ } throw error; }
    try { assertCurrent(h); saveHidden(h, (hidden) => withCompanionShown(hidden, key, shown)); } catch { /* switched */ }
  });
}

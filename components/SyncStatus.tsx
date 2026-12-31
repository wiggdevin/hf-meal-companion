"use client";

import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { useCallback, useEffect, useState } from "react";
import { BODY_PROFILE_CHANGED_EVENT } from "@/lib/body-profile-client";
import { storedUser } from "@/lib/device/stored-session";
import { readAccountItem } from "@/lib/device/account-storage";
import { ticksToSend, TICKS_ITEM } from "@/lib/shopping/offline/ticks-item";
import { deferredEntryIds } from "@/lib/log/deferred-store";
import { readPending } from "@/lib/log/pending";
import { browserClient } from "@/lib/supabase/client";
import { lastError, lastSyncAt, SYNCED_EVENT, syncOnce } from "@/lib/sync/client";
import { queuedEntityIds } from "@/lib/sync/idb";
import { pendingCount, retryParked } from "@/lib/sync/outbox";
import { HELD_LINE, legacyHeldCount } from "@/lib/device/legacy-adoption";
import { installHeldChangesConsole } from "@/lib/device/legacy-recovery";
import AutoHeight from "@/components/ui/AutoHeight";
import Button, { type ButtonStatus } from "@/components/ui/Button";
import { useButtonStatus } from "@/components/ui/useButtonStatus";

export type SyncStatusState = {
  email: string | null; pending: number; lastSync: string | null; error: string | null;
  syncing: boolean; loaded: boolean; held?: number;
};

type SyncIdentityClient = { auth: { getSession: () => Promise<{ data: { session: { user: { id?: string; email?: string | null } } | null } }> } };

function ago(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h} h ago` : new Date(iso).toLocaleDateString();
}

export function syncErrorCopy(error: string): string {
  if (/failed with (401|403)\b/.test(error)) return "Sign in again to sync";
  if (/failed to fetch|load failed|networkerror|network request|offline|timed out|timeout|abort/i.test(error)) return "Couldn't reach the server";
  return "Couldn't sync just now";
}

export function statusLine(state: SyncStatusState): string {
  if (!state.loaded) return "Checking sync status…";
  const pending = state.pending > 0 ? ` ${state.pending} change${state.pending === 1 ? "" : "s"} waiting to send.` : "";
  if (state.email === null) return `This phone only. Sign in to see the same list on every device.${pending}`;
  if (state.error !== null) return `${syncErrorCopy(state.error)}. Your data is safe on this phone.`;
  return `Last synced ${ago(state.lastSync)}.${pending || " Everything is sent."}`;
}

export function SyncCard({ state, onSync, syncStatus }: { state: SyncStatusState; onSync: () => void; syncStatus?: ButtonStatus }) {
  const signedOut = state.email === null;
  return (
    <section aria-label="Sync" className="flex flex-col gap-1 pb-3">
      <p className="m-0 text-caption text-muted">Account email</p>
      <p className="m-0 text-body-sm font-semibold text-graphite [overflow-wrap:anywhere]">
        {!state.loaded ? "Checking…" : signedOut ? "Signed out" : state.email}
      </p>
      <div className="flex items-center justify-between gap-3">
        <AutoHeight className="min-w-0 flex-1">
          <p className="m-0 text-caption text-muted" aria-live="polite">
            {state.syncing ? (state.error === null ? "Syncing…" : "Retrying…") : statusLine(state)}
          </p>
          {(state.held ?? 0) > 0 && <p className="m-0 mt-1 text-caption text-muted">{HELD_LINE(state.held ?? 0)}</p>}
        </AutoHeight>
        {state.loaded && !signedOut && (
          <Button variant="secondary" size="sm" onClick={onSync} status={syncStatus} confirmLabel="Synced" errorLabel="Try again" className="shrink-0">
            Sync now
          </Button>
        )}
      </div>
    </section>
  );
}

export function listenForSyncStatusRefresh(target: EventTarget, refresh: () => void): () => void {
  const signals = [SYNCED_EVENT, BODY_PROFILE_CHANGED_EVENT];
  for (const s of signals) target.addEventListener(s, refresh);
  return () => { for (const s of signals) target.removeEventListener(s, refresh); };
}

/** Changes this phone has not sent: queued, or a meal or a tick that is kept outside the queue. The line and the button both read this. */
async function waitingChanges(h: AccountHandle): Promise<number> {
  const [ops, queued, waiting, records] = await Promise.all([pendingCount(h), queuedEntityIds(h, "log_entries"), deferredEntryIds(h), readPending(h)]);
  const deleted = new Set(records.filter((r) => r.state === "deleted").map((r) => r.entryId));
  // A request the server has not confirmed may be held by its pending record alone, and so may the delete of a meal that the server has.
  const held = records.filter((r) => (r.userId === h.userId || r.userId === null) && (r.state === "deleted" ? r.confirmed : !r.confirmed && r.request !== undefined));
  const meals = new Set([...waiting.filter((id) => !deleted.has(id)), ...held.map((r) => r.entryId)].filter((id) => !queued.has(id)));
  return ops + meals.size + ticksToSend(readAccountItem(h, TICKS_ITEM));
}

export async function loadSyncStatus(
  client: SyncIdentityClient = browserClient(), h: AccountHandle | null = currentAccountOrNull(),
): Promise<Pick<SyncStatusState, "email" | "pending" | "lastSync" | "error" | "held">> {
  const { data } = await client.auth.getSession();
  const [pending, lastSync, error] = h === null ? [0, null, null] : await Promise.all([waitingChanges(h), lastSyncAt(h), lastError(h)]);
  const held = await legacyHeldCount().catch(() => 0);
  // Without a network an expired sign-in gives no session, but the account is still open here.
  const kept = h === null ? null : storedUser();
  const mine = [data.session?.user, kept].find((u) => u && (h === null || u.id === h.userId));
  return { email: mine?.email ?? null, pending, lastSync, error, held };
}

/** The sync state of this phone, kept current, with the action that sends what is waiting. */
export function useSyncStatus(): { state: SyncStatusState; onSync: () => void; syncStatus: ButtonStatus } {
  const [state, setState] = useState<SyncStatusState>({ email: null, pending: 0, lastSync: null, error: null, syncing: false, loaded: false });
  const button = useButtonStatus();
  const refresh = useCallback(async () => {
    try {
      const snapshot = await loadSyncStatus();
      if ((snapshot.held ?? 0) > 0) installHeldChangesConsole();
      setState((s) => ({ ...s, ...snapshot, loaded: true }));
    } catch { /* A failed read is not a sign-out: what was known stays, and the next read tries again. */ }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const onStale = () => void refresh();
    const stop = listenForSyncStatusRefresh(window, onStale);
    const t = window.setInterval(onStale, 30_000);
    return () => { stop(); window.clearInterval(t); };
  }, [refresh]);

  const handleSync = async () => {
    setState((s) => ({ ...s, syncing: true }));
    const h = currentAccountOrNull();
    await button.run(async () => {
      if (h === null) return;
      await retryParked(h).catch(() => undefined);
      let { push } = await syncOnce(h);
      // What is kept outside the queue goes now, whatever its next try was set to.
      const [{ drainDeferredPicks }, { retryPendingReconciles }] = await Promise.all([import("@/lib/log/picked-deferred"), import("@/lib/log/reconcile")]);
      const refused = await retryPendingReconciles(h, Date.now, true) + (await drainDeferredPicks(h, { all: true })).refused.length;
      if (ticksToSend(readAccountItem(h, TICKS_ITEM))) await import("@/lib/shopping/offline/ticks").then((t) => t.sendTicks(h)).catch(() => undefined);
      // That can queue a delete or a later edit. A pass that ran already does not take it, so there are two tries.
      for (let i = 0; i < 2 && (await pendingCount(h)); i += 1) push = (await syncOnce(h)).push;
      if (push.failed || refused || await waitingChanges(h)) throw new Error("some changes could not be sent");
    });
    setState((s) => ({ ...s, syncing: false }));
    await refresh();
  };

  return { state, onSync: () => void handleSync(), syncStatus: button.status };
}

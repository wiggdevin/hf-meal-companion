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

/** Meals this phone has not sent: queued, waiting, or held by a pending record alone. Count and result both read this. */
async function unsentMeals(h: AccountHandle) {
  const [queued, waiting, records] = await Promise.all([queuedEntityIds(h, "log_entries"), deferredEntryIds(h), readPending(h)]);
  // A request the server has not confirmed may be held by its pending record alone.
  const unsent = records.filter((r) => !r.confirmed && r.state !== "deleted" && r.request !== undefined && (r.userId === h.userId || r.userId === null));
  const unqueued = [...new Set([...waiting, ...unsent.map((r) => r.entryId)])].filter((id) => !queued.has(id));
  return { queued, unqueued };
}

export async function loadSyncStatus(
  client: SyncIdentityClient = browserClient(), h: AccountHandle | null = currentAccountOrNull(),
): Promise<Pick<SyncStatusState, "email" | "pending" | "lastSync" | "error" | "held">> {
  const { data } = await client.auth.getSession();
  const [queued, meals, lastSync, error] = h === null ? [0, { unqueued: [] }, null, null]
    : await Promise.all([pendingCount(h), unsentMeals(h), lastSyncAt(h), lastError(h)]);
  const held = await legacyHeldCount().catch(() => 0);
  // Without a network an expired sign-in gives no session, but the account is still open here.
  const kept = h === null ? null : storedUser();
  const mine = [data.session?.user, kept].find((u) => u && (h === null || u.id === h.userId));
  return { email: mine?.email ?? null, pending: queued + meals.unqueued.length + (h ? ticksToSend(readAccountItem(h, TICKS_ITEM)) : 0), lastSync, error, held };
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
      const { push } = await syncOnce(h);
      // A waiting meal goes now, whatever its next try was set to.
      const meals = await (await import("@/lib/log/picked-deferred")).drainDeferredPicks(h, { all: true });
      const left = await unsentMeals(h);
      if (push.failed || meals.refused.length || left.queued.size || left.unqueued.length) throw new Error("some changes could not be sent");
    });
    setState((s) => ({ ...s, syncing: false }));
    await refresh();
  };

  return { state, onSync: () => void handleSync(), syncStatus: button.status };
}

"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AccountHandle } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { onOtherTabActivity } from "@/lib/training/tab-lock";
import { useOnline } from "@/lib/use-online";
import { createTrainingStore, type TrainingClient, type TrainingStore, type TrainingView } from "./store";

/** Account-lifetime training store: reloads local state, syncs, and listens to visibility/online/tab events. */
export function useTrainingStore(
  h: AccountHandle, client: TrainingClient, opts: { openSessionId?: string | null; tabId?: string } = {},
): { store: TrainingStore; view: TrainingView } {
  const [store] = useState(() => createTrainingStore(h, client, opts.tabId));
  const view = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const online = useOnline(); const prevOnline = useRef(online);
  const openRef = useRef<string | null>(opts.openSessionId ?? null);
  useEffect(() => { openRef.current = opts.openSessionId ?? null; }, [opts.openSessionId]);
  useEffect(() => {
    if (!prevOnline.current && online && openRef.current !== null) void store.refreshSession(openRef.current);
    prevOnline.current = online;
  }, [online, store]);
  useEffect(() => {
    void store.reload(); void store.sync(true);
    const back = () => {
      if (document.visibilityState !== "visible") return;
      void store.reload(); void store.sync(true);
      if (openRef.current !== null) void store.refreshSession(openRef.current);
    };
    const synced = () => { void store.reload(); };
    const stopOtherTabs = onOtherTabActivity(h.userId, synced, store.tabId);
    document.addEventListener("visibilitychange", back); window.addEventListener("online", back);
    window.addEventListener(SYNCED_EVENT, synced);
    return () => {
      stopOtherTabs(); document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back); window.removeEventListener(SYNCED_EVENT, synced);
    };
  }, [h.userId, store]);
  return { store, view };
}

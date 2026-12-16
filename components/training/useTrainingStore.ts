"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AccountHandle } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { onOtherTabActivity } from "@/lib/training/tab-lock";
import { useOnline } from "@/lib/use-online";
import { createTrainingStore, type TrainingClient, type TrainingStore, type TrainingView } from "./store";

/**
 * The store of one account for as long as the screen is open. This phone's copy is read first, so a
 * session shows with no signal; then what waits is sent and the server is asked for the rest. Both
 * happen again when the phone is unlocked and when the connection returns. Sibling tabs on this
 * device notify each other so writes serialized without Web Locks show up promptly.
 */
export function useTrainingStore(
  h: AccountHandle,
  client: TrainingClient,
  opts: { openSessionId?: string | null; tabId?: string } = {},
): { store: TrainingStore; view: TrainingView } {
  const [store] = useState(() => createTrainingStore(h, client, opts.tabId));
  const view = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const online = useOnline();
  const prevOnline = useRef(online);
  const openSessionRef = useRef<string | null>(opts.openSessionId ?? null);
  useEffect(() => { openSessionRef.current = opts.openSessionId ?? null; }, [opts.openSessionId]);

  useEffect(() => {
    if (!prevOnline.current && online && openSessionRef.current !== null) {
      void store.refreshSession(openSessionRef.current);
    }
    prevOnline.current = online;
  }, [online, store]);

  useEffect(() => {
    void store.reload();
    void store.sync(true);
    const back = () => {
      if (document.visibilityState === "visible") {
        void store.reload();
        void store.sync(true);
        if (openSessionRef.current !== null) void store.refreshSession(openSessionRef.current);
      }
    };
    const synced = () => { void store.reload(); };
    const stopOtherTabs = onOtherTabActivity(h.userId, () => { void store.reload(); }, store.tabId);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    window.addEventListener(SYNCED_EVENT, synced);
    return () => {
      stopOtherTabs();
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
      window.removeEventListener(SYNCED_EVENT, synced);
    };
  }, [h.userId, store]);
  return { store, view };
}

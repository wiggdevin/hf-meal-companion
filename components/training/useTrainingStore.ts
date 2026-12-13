"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { AccountHandle } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { createTrainingStore, type TrainingClient, type TrainingStore, type TrainingView } from "./store";

/**
 * The store of one account for as long as the screen is open. This phone's copy is read first, so a
 * session shows with no signal; then what waits is sent and the server is asked for the rest. Both
 * happen again when the phone is unlocked and when the connection returns.
 */
export function useTrainingStore(h: AccountHandle, client: TrainingClient): { store: TrainingStore; view: TrainingView } {
  const [store] = useState(() => createTrainingStore(h, client));
  const view = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  useEffect(() => {
    void store.reload();
    void store.sync(true);
    const back = () => { if (document.visibilityState === "visible") { void store.reload(); void store.sync(true); } };
    const synced = () => { void store.reload(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    window.addEventListener(SYNCED_EVENT, synced);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
      window.removeEventListener(SYNCED_EVENT, synced);
    };
  }, [store]);
  return { store, view };
}

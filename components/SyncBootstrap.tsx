"use client";

import { useEffect } from "react";
import { mountAccountSync } from "@/lib/sync/account-sync";
import { SYNCED_EVENT } from "@/lib/sync/client";

export default function SyncBootstrap() {
  useEffect(() => mountAccountSync(), []);
  // The phone finishes an Apple Health sync whichever screen is open, so the word goes out from here. One event for each sync, not for each status it sends.
  useEffect(() => {
    let last: string | null = null;
    const onStatus = (e: Event) => {
      const { syncing, lastSync } = (e as CustomEvent<{ syncing?: boolean; lastSync?: string | null } | null>).detail ?? {};
      if (syncing !== false || !lastSync || lastSync === last) return;
      last = lastSync; window.dispatchEvent(new Event(SYNCED_EVENT));
    };
    window.addEventListener("jadas:health-status", onStatus);
    return () => window.removeEventListener("jadas:health-status", onStatus);
  }, []);
  return null;
}

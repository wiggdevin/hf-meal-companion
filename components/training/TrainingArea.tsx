"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull, isAccountReady } from "@/lib/device/account";
import { accountEpoch, subscribeSchedule } from "@/lib/training/schedule";
import type { TrainingClient } from "./store";

type Parts = { AccountTraining: typeof import("./AccountTraining").default; client: TrainingClient };
let loaded: Parts | null = null;

/**
 * The screens and the client that stores and sends. Both load on demand: the page keeps its size, and the
 * client is one chunk for this page and for lib/sync/post-sync.ts, which asks for it after every successful
 * sync. The service worker keeps both once they were fetched, so Train opens with no signal.
 */
const loadParts = async (): Promise<Parts> => {
  const [screens, client] = await Promise.all([import("./AccountTraining"), import("@/lib/training/sessions-client")]);
  return (loaded = { AccountTraining: screens.default, client });
};

/** `failed`: the phone has no connection and never fetched them. It tries again when the connection returns. */
function useParts(): { parts: Parts | null; failed: boolean; retry: () => void } {
  const [parts, setParts] = useState(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt((n) => n + 1);
  useEffect(() => {
    if (parts !== null) return;
    let wanted = true;
    loadParts().then((next) => { if (wanted) setParts(next); }, () => { if (wanted) setFailed(true); });
    window.addEventListener("online", retry);
    return () => { wanted = false; window.removeEventListener("online", retry); };
  }, [parts, attempt]);
  return { parts, failed, retry };
}

const readyEpoch = () => (isAccountReady() ? accountEpoch() : undefined);

/**
 * Training sessions on Train: start one, go on with the live one, look back at a finished one. It
 * reads this phone first and stands on its own, so it works with no health data and no connection.
 * Keyed by the sign-in: another account gets a new screen, with nothing of the one before.
 */
export default function TrainingArea() {
  const epoch = useSyncExternalStore(subscribeSchedule, readyEpoch, () => undefined);
  const { parts, failed, retry } = useParts();
  const h = epoch === undefined ? null : currentAccountOrNull();
  if (h === null) return null;
  if (parts !== null) return <parts.AccountTraining key={epoch} h={h} client={parts.client} />;
  return failed ? <Notice tone="attention" title="This screen isn't on your phone yet" action={{ label: "Try again", onClick: retry }}>
    What you recorded is safe on this phone. Connect once to load the screen.</Notice> : null;
}

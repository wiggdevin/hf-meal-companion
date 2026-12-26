"use client";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull, isAccountReady } from "@/lib/device/account";
import { accountEpoch, subscribeSchedule } from "@/lib/training/schedule";
import type { TrainingClient } from "./store";

type Parts = { AccountTraining: typeof import("./AccountTraining").default; client: TrainingClient };
let loaded: Parts | null = null;
const loadParts = async (): Promise<Parts> => {
  const [screens, client] = await Promise.all([import("./AccountTraining"), import("@/lib/training/sessions-client")]);
  return (loaded = { AccountTraining: screens.default, client });
};
const readyEpoch = () => (isAccountReady() ? accountEpoch() : undefined);
/** Training sessions shell on `/train`: loads AccountTraining and sessions-client on demand, keyed by sign-in. */
export default function TrainingArea() {
  const epoch = useSyncExternalStore(subscribeSchedule, readyEpoch, () => undefined);
  const [parts, setParts] = useState(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt((n) => n + 1);
  useEffect(() => {
    if (parts) return; let wanted = true;
    loadParts().then((next) => { if (wanted) setParts(next); }, () => { if (wanted) setFailed(true); });
    window.addEventListener("online", retry); return () => { wanted = false; window.removeEventListener("online", retry); };
  }, [parts, attempt]);
  // One object for one sign-in: everything under it reads again when it changes.
  const h = useMemo(() => (epoch === undefined ? null : currentAccountOrNull()), [epoch]);
  if (!h) return null;
  if (parts) return <parts.AccountTraining key={epoch} h={h} client={parts.client} />;
  return failed ? <Notice tone="attention" title="This screen isn't on your phone yet" action={{ label: "Try again", onClick: retry }}>
    What you recorded is safe on this phone. Connect once to load the screen.</Notice> : null;
}

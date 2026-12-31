"use client";
import dynamic from "next/dynamic";
import { useEffect, useId, useState, type ReactNode } from "react";
import AutoHeight from "@/components/ui/AutoHeight";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { loadStore } from "@/lib/store";
import { readTrainingPrefs } from "@/lib/training/device-prefs";
import { readHistory } from "@/lib/training/prior-client";
import type { TrainingHistory } from "@/lib/training/records";
import { Aside, preferredDistance, SheetDialog } from "./ui";

const Reading = () => <Aside>Reading your history…</Aside>;
const load = () => import("./HistoryBody"), HistoryBody = dynamic(load, { ssr: false, loading: Reading });
/** The units the person last picked on this phone, else those of the settings. */
export const unitsOf = (h: AccountHandle) => ({ weight: readTrainingPrefs(h).loadUnit ?? loadStore().settings.weightUnit ?? "lb", distance: preferredDistance(h) });

/** A name that opens what was done of that exercise, or without one of every run. */
export default function HistoryButton({ exercise, className, children }: { exercise: string | null; className: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" aria-haspopup="dialog" className={`tap min-h-11 text-left ${className}`} onClick={() => setOpen(true)}>{children}</button>
    {open && <HistorySheet exercise={exercise} onClose={() => setOpen(false)} />}</>;
}
function HistorySheet({ exercise, onClose }: { exercise: string | null; onClose: () => void }) {
  const [h] = useState(currentAccountOrNull), titleId = useId();
  const [got, setGot] = useState<TrainingHistory | "failed" | null>(null), [tries, setTries] = useState(0);
  useEffect(() => {
    if (!h) return; let live = true;
    // The part that shows it comes along, so without a connection both say so in one place.
    Promise.all([readHistory(h, unitsOf(h), exercise), load()]).then(([next]) => { if (live) setGot(next); }, () => { if (live) setGot("failed"); });
    return () => { live = false; };
  }, [h, exercise, tries]);
  return <SheetDialog title={exercise ?? "Your runs"} titleId={titleId} onClose={onClose}><AutoHeight>
    {got === null ? <Reading /> : got !== "failed" ? <HistoryBody {...got} />
      : <Notice tone="error" title="Your history can't be read right now" action={{ label: "Try again", onClick: () => { setGot(null); setTries(tries + 1); } }}>It needs a connection. What you recorded is safe.</Notice>}
  </AutoHeight></SheetDialog>;
}

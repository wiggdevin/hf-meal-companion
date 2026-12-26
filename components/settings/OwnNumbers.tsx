"use client";
import { useEffect, useRef, useState } from "react";
import Stepper from "@/components/Stepper";
import Button from "@/components/ui/Button";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Disclosure from "@/components/ui/Disclosure";
import OnPage from "./OnPage";
import { CAPTION } from "./settings-styles";

export type OwnNumber = { label: string; value: number; step: number; unit: string; caption: string | null; onChange: (value: number) => void };

/** For a person who wants other numbers than the plan's. Closed, unless numbers of their own are in force. */
export default function OwnNumbers({ numbers, saving, pinned, onByMacro, onReset }: {
  numbers: OwnNumber[]; saving: boolean; pinned: boolean; onByMacro: (() => void) | null; onReset: () => void;
}) {
  const [asking, setAsking] = useState(false), [reset, setReset] = useState<"no" | "sent" | "done">("no"), box = useRef<HTMLDivElement>(null);
  if (reset === "sent" && !pinned) setReset("done"); else if (reset === "done" && pinned) setReset("no");
  // The reset button leaves with the numbers it removes. Focus goes to the row it was in.
  useEffect(() => { if (reset === "done") box.current?.querySelector("button")?.focus({ preventScroll: true }); }, [reset]);
  return <div ref={box}><p role="status" className="sr-only">{saving ? "Saving your numbers…" : reset === "done" ? "Your plan sets your numbers again." : ""}</p>
  <Disclosure variant="row" divider heading={3} title="Set your own numbers" defaultOpen={pinned}
    aside={saving ? "Saving…" : pinned ? "In use" : undefined} bodyClassName="flex flex-col gap-4 pb-3 pt-2">
    {numbers.map(({ caption, ...number }) => <div key={number.label} className="flex flex-col gap-1">
      <Stepper {...number} />{caption && <p className={`m-0 ${CAPTION}`}>{caption}</p>}</div>)}
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={onByMacro ?? undefined} disabled={!onByMacro}>Set grams or percent</Button>
      {pinned && <Button variant="tertiary" size="sm" aria-haspopup="dialog" onClick={() => setAsking(true)}>Reset to your plan</Button>}
    </div>
    {asking && <OnPage><ConfirmSheet title="Reset to your plan?" confirmLabel="Reset targets" destructive
      onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); setReset("sent"); onReset(); }}>
      Your own calorie and protein numbers are removed. Your targets go back to what your plan works out from your profile.
    </ConfirmSheet></OnPage>}
  </Disclosure></div>;
}

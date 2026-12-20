"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import RuleMark from "@/components/ui/RuleMark";
import type { ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { displayAmount } from "@/lib/recipes/preview-display";

export type PurchaseWindowPatch = Partial<Pick<ShoppingPurchaseWindow, "checked" | "note">>;

export default function ShoppingPurchaseWindowCard({ window, line, onPatch }: {
  window: ShoppingPurchaseWindow; line: ShoppingLine;
  onPatch: (window: ShoppingPurchaseWindow, patch: PurchaseWindowPatch) => Promise<void>;
}) {
  const [noteDraft, setNoteDraft] = useState({ base: window.note ?? "", value: window.note ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const note = noteDraft.base === (window.note ?? "") ? noteDraft.value : (window.note ?? "");
  const feedback = useActionFeedback(), boughtFeedback = useActionFeedback();

  async function patch(change: PurchaseWindowPatch) {
    setBusy(true); setError(null);
    try {
      const isNote = change.note !== undefined;
      await (isNote ? feedback : boughtFeedback).run(() => onPatch(window, change), {
        kind: "commit", confirm: isNote ? "control" : "notice",
        successMessage: isNote ? "Week note saved." : (change.checked ? "Marked bought this week." : "Marked not bought this week."),
        failureMessage: (c) => (c instanceof Error ? c.message : (isNote ? "This week's note did not save." : "This week's item did not save.")),
      });
    } catch (c) { setError(c instanceof Error ? c.message : "This week's item did not save. Try again."); }
    finally { setBusy(false); }
  }

  return <div className="shell"><article className="surface flex flex-col gap-2 p-4">
    <div className="flex items-center justify-between gap-2">
      <strong>{line.name}</strong>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" aria-label={`Bought ${line.name} for ${window.windowStartDate}`} checked={window.checked} disabled={busy}
          onChange={(e) => void patch({ checked: e.target.checked })} />Bought this week
      </label>
    </div>
    <RuleMark mark={line.ruleMark} className="flex-wrap" />
    <div className="grid grid-cols-2 gap-2 text-sm">
      <div><span className="ground-muted block">Need</span>{window.needGrams === null ? "Amount unknown" : `${displayAmount(window.needGrams)} g`}</div>
      <div><span className="ground-muted block">Buy</span>{window.buyGrams === null ? "Amount unknown" : `${displayAmount(window.buyGrams)} g`}</div>
    </div>
    {window.confirmedStockGrams !== null && <p className="ground-muted m-0 text-sm">{displayAmount(window.confirmedStockGrams)} g confirmed stock allocated here.</p>}
    <div className="flex items-end gap-2">
      <label className="flex flex-1 flex-col gap-1 text-sm">Week note<input className="well min-h-11 w-full px-3" value={note} onChange={(e) => setNoteDraft({ base: window.note ?? "", value: e.target.value })} /></label>
      <Button {...feedback.controlProps} disabled={busy || note === (window.note ?? "")} confirmLabel="Saved" onClick={() => void patch({ note: note || null })}>Save note</Button>
    </div>
    {error && <p role="alert" className="m-0 text-sm text-alert">{error}</p>}
    {[feedback, boughtFeedback].map((fb, i) => <ActionFeedbackToast key={i} notice={fb.notice} onDismiss={fb.dismiss} />)}
  </article></div>;
}

"use client";

import { useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Disclosure from "@/components/ui/Disclosure";
import RuleMark from "@/components/ui/RuleMark";
import type { ShoppingLine } from "@/lib/shopping/types";
import { displayAmount } from "@/lib/recipes/preview-display";
import { CATEGORY_LABEL, mealLabel, shoppingDate } from "@/lib/shopping/labels";
import { isCookedUnknownRaw } from "@/lib/shopping/purchase-form";

export type ShoppingLinePatch = Partial<Pick<ShoppingLine, "name" | "checked" | "pinned" | "note" | "storePlaceId">>;

export default function ShoppingLineCard({ line, selected = true, showBought = true, focusStock = 0, onSelectedChange, onPatch, onConfirmPantry, pantryGrams }: {
  line: ShoppingLine; selected?: boolean; onSelectedChange?: (selected: boolean) => void; showBought?: boolean;
  focusStock?: number; onPatch?: (line: ShoppingLine, patch: ShoppingLinePatch) => Promise<void>;
  onConfirmPantry?: (line: ShoppingLine, grams: number) => Promise<void>; pantryGrams?: number | null;
}) {
  const initialStock = (pantryGrams !== undefined ? pantryGrams : line.confirmedStockGrams && line.confirmedStockGrams > 0 ? line.confirmedStockGrams : (line.pantryCheck?.staleGrams ?? line.confirmedStockGrams))?.toString() ?? "";
  const [noteDraft, setNoteDraft] = useState({ base: line.note ?? "", value: line.note ?? "" });
  const [nameDraft, setNameDraft] = useState({ base: line.name, value: line.name });
  const [stockDraft, setStockDraft] = useState({ base: initialStock, value: initialStock });
  const [busy, setBusy] = useState(false), stockRef = useRef<HTMLInputElement>(null);
  const nameFb = useActionFeedback(), noteFb = useActionFeedback(), stateFb = useActionFeedback();
  useEffect(() => { if (focusStock > 0) stockRef.current?.focus(); }, [focusStock]);
  const note = noteDraft.base === (line.note ?? "") ? noteDraft.value : (line.note ?? "");
  const name = nameDraft.base === line.name ? nameDraft.value : line.name;
  const stock = stockDraft.base === initialStock ? stockDraft.value : initialStock;

  async function run(action: () => Promise<void>, feedback: ReturnType<typeof useActionFeedback>, successMessage: string, confirm: "control" | "notice" = "control") {
    setBusy(true);
    try { await feedback.run(action, { kind: "commit", confirm, successMessage, failureMessage: (c) => (c instanceof Error ? c.message : "Could not save this item.") }); }
    finally { setBusy(false); }
  }

  return <article className="flex flex-col gap-3 rounded-2xl border border-hairline p-3">
    <div className="flex items-start justify-between gap-2">
      <div><strong className="block">{line.name}</strong><span className="ground-muted text-sm">{line.origin === "manual" ? CATEGORY_LABEL.manual : CATEGORY_LABEL[line.category]}</span></div>
      {showBought && <label className="flex min-h-11 min-w-11 items-center justify-center gap-2 text-sm">
        <input type="checkbox" aria-label={`Bought ${line.name}`} checked={line.checked} disabled={!onPatch || busy}
          onChange={(e) => { const checked = e.target.checked; void run(() => onPatch!(line, { checked }), stateFb, checked ? "Marked bought." : "Marked not bought.", "notice"); }} />
        <span className="sr-only">Bought</span>
      </label>}
    </div>
    <RuleMark mark={line.ruleMark} className="flex-wrap" />
    {line.origin === "manual" && <div className="flex items-end gap-2">
      <label className="flex flex-1 flex-col gap-1 text-sm">Item name<input className="well min-h-11 w-full px-3" maxLength={160} value={name} onChange={(e) => setNameDraft({ base: line.name, value: e.target.value })} /></label>
      <Button {...nameFb.controlProps} disabled={!onPatch || busy || !name.trim() || name.trim() === line.name} confirmLabel="Saved"
        onClick={() => void run(() => onPatch!(line, { name: name.trim() }), nameFb, "Item name saved.")}>Save name</Button>
    </div>}
    {line.origin === "plan" && <div className="grid grid-cols-2 gap-2 text-sm">
      <div><span className="ground-muted block">Need</span>{line.needGrams === null ? "Amount unknown" : `${displayAmount(line.needGrams)} g`}</div>
      <div><span className="ground-muted block">Buy</span>{line.buyGrams === null ? "Amount unknown" : `${displayAmount(line.buyGrams)} g`}
        {line.packageGrams !== null && <span className="ground-muted block">Package {displayAmount(line.packageGrams)} g</span>}</div>
    </div>}
    {line.purchaseConversionStatus !== "known" && line.origin === "plan" && <p className="ground-muted m-0 text-sm">
      {isCookedUnknownRaw(line) ? "Listed from a cooked recipe amount; raw purchase weight is not converted, so check how much to buy."
        : line.purchaseConversionStatus === "unknown" ? "The package size isn't known, so the Buy amount is a guess." : "The Buy amount is estimated from a typical package."}
    </p>}
    {line.sources.length > 0 && <Disclosure variant="row" size="sm" bodyClassName="pb-2 text-sm" title={`Needed for ${line.sources.length} planned use${line.sources.length === 1 ? "" : "s"}`}>
      <ul className="m-0 list-disc pl-5">{line.sources.map((s, i) => <li key={`${s.recipeRevisionId}-${s.ingredientSeq}-${i}`}>{shoppingDate(s.localDate)} · {mealLabel(s.slotId)}{s.requiredGrams === null ? " · amount unknown" : ` · ${displayAmount(s.requiredGrams)} g`}</li>)}</ul>
    </Disclosure>}
    {line.identity && <>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">Have already (grams)<input ref={stockRef} className="well min-h-11 w-36 px-3" type="number" min="0" step="any" value={stock} onChange={(e) => setStockDraft({ base: initialStock, value: e.target.value })} /></label>
        <Button disabled={!onConfirmPantry || busy || stock === "" || !Number.isFinite(Number(stock)) || Number(stock) < 0}
          onClick={() => void run(() => onConfirmPantry!(line, Number(stock)), stateFb, "Stock confirmed.", "notice")}>Confirm stock</Button>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={selected} onChange={(e) => onSelectedChange?.(e.target.checked)} />Use in next plan</label>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={line.pinned} disabled={!onPatch || busy}
        onChange={(e) => { const pinned = e.target.checked; void run(() => onPatch!(line, { pinned }), stateFb, pinned ? "Ingredient kept in plan." : "Ingredient unpinned.", "notice"); }} />Keep this ingredient in my plan</label>
    </>}
    <div className="flex items-end gap-2">
      <label className="flex flex-1 flex-col gap-1 text-sm">Note<input className="well min-h-11 w-full px-3" value={note} onChange={(e) => setNoteDraft({ base: line.note ?? "", value: e.target.value })} /></label>
      <Button {...noteFb.controlProps} disabled={!onPatch || busy || note === (line.note ?? "")} confirmLabel="Saved"
        onClick={() => void run(() => onPatch!(line, { note: note || null }), noteFb, "Note saved.")}>Save note</Button>
    </div>
    {[nameFb, noteFb, stateFb].map((fb, i) => <ActionFeedbackToast key={i} notice={fb.notice} onDismiss={fb.dismiss} />)}
  </article>;
}

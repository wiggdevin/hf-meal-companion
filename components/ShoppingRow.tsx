"use client";

import { useId, useState } from "react";
import { Check, MoreHorizontal, X } from "lucide-react";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import ShoppingLineCard, { type ShoppingLinePatch } from "@/components/ShoppingLineCard";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import { RecallDetail, RecallTag } from "@/components/shopping/RecallReport";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import GlassSelect from "@/components/ui/GlassSelect";
import { AISLES, type Aisle } from "@/lib/foods/aisle";
import { RULE_MARK_LABEL, ruleMarkReason } from "@/lib/rule-mark";
import { displayAmount } from "@/lib/recipes/preview-display";
import { isCookedUnknownRaw } from "@/lib/shopping/purchase-form";
import type { ShoppingLine } from "@/lib/shopping/types";

/** "400 g · for 3 meals · ripe ones": what the row says under the item's name. */
export function rowMeta(line: ShoppingLine): string | null {
  const grams = line.buyGrams ?? line.needGrams;
  const meals = new Set(line.sources.map((source) => `${source.localDate}:${source.slotId}`)).size;
  const parts = [
    grams === null ? (isCookedUnknownRaw(line) ? "Raw weight unknown" : null) : `${displayAmount(grams)} g`,
    meals === 0 ? null : `for ${meals} meal${meals === 1 ? "" : "s"}`,
    line.note,
  ].filter((part): part is string => !!part);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * One item on the list (2026-10-02): the whole row ticks it off, a round check shows it, and the
 * full editor (name, note, stock, plan pin) opens below it on demand. A manual item can be removed.
 * A line marked against the account's food rules carries the short tag on its second line; the
 * checkbox's name says the verdict and reason once, and the editor shows the sentence. The mark never
 * hides the line.
 */
export default function ShoppingRow({ line, checked, busy = false, byWeek = false, onToggle, onDelete, onPatch,
  onConfirmPantry, onCheckPantry, selected, onSelectedChange, section, store, recalls, estimatedPrice }: {
  line: ShoppingLine; checked: boolean; busy?: boolean;
  /** A monthly list's plan item: ticked week by week below, so the row says so and is not a checkbox. */
  byWeek?: boolean;
  onToggle: () => void; onDelete?: () => void;
  onPatch?: (line: ShoppingLine, patch: ShoppingLinePatch) => Promise<void>;
  onConfirmPantry?: (line: ShoppingLine, grams: number) => Promise<void>;
  /** JD-005: opens the existing pantry confirm flow ("Still have it?") for a stale pantry item. */
  onCheckPantry?: () => void;
  selected?: boolean; onSelectedChange?: (selected: boolean) => void;
  /** S2: the section the line shows in and a move to another (the list saves it on the account). */
  section?: { current: Aisle; onMove: (section: Aisle) => void };
  /** S8: the saved store the line is bought at ("" is none) and a move to another. Absent: no saved stores. */
  store?: { current: string; options: { value: string; label: string }[]; onMove: (placeId: string | null) => void };
  /** S9: FDA recall reports that name this line's product (a report to check, never a verdict). */
  recalls?: readonly RecallReportAlert[];
  /** Blueprint §3.2/§3.5: estimated price for this line under active store/mode, or "—" when unpriced. */
  estimatedPrice?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [focusStock, setFocusStock] = useState(0);
  const panelId = `${useId().replace(/:/g, "")}-details`;
  const meta = rowMeta(line);
  const mark = line.ruleMark ?? null;
  const markLabel = mark ? `. ${RULE_MARK_LABEL[mark.verdict]}: ${ruleMarkReason(mark)}` : "";
  const status = byWeek ? (checked ? "Bought this week" : "Tick by week below") : null;
  const hasRecall = !!recalls?.length;
  const pantryCheck = line.pantryCheck ?? null;
  const canConfirmLocally = Boolean(line.identity && onConfirmPantry);
  const canCheckPantry = Boolean(onCheckPantry || canConfirmLocally);
  function handleCheckPantry() {
    if (onCheckPantry) { onCheckPantry(); return; }
    if (canConfirmLocally) {
      setOpen(true);
      setFocusStock((count) => count + 1);
    }
  }
  const details = [status, meta].filter(Boolean).join(" · ");
  const body = <>
    <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
      checked ? "bg-selected text-on-selected" : "well"}`}>{checked && <Check size={15} strokeWidth={2.4} />}</span>
    <span className="flex min-w-0 flex-col">
      <span className={`truncate text-body ${checked ? "text-muted line-through" : "font-medium text-charcoal"}`}>
        {line.name}</span>
      {(details || mark || hasRecall) && <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <RuleMark mark={mark} variant="tag" />
        {hasRecall && <RecallTag />}
        {details && <span className="min-w-0 truncate text-tiny text-muted">{details}</span>}
      </span>}
    </span>
  </>;
  return <li className="flex flex-col" data-line-id={line.id}>
    <div className="flex min-h-12 items-center gap-1">
      {byWeek ? <div className="flex min-h-12 min-w-0 flex-1 items-center gap-3 pr-2">{body}</div>
        : <button type="button" role="checkbox" aria-checked={checked} disabled={busy}
          aria-label={`${line.name}, ${checked ? "in cart" : "to buy"}${markLabel}${hasRecall ? ". Recall report, see details" : ""}`}
          onClick={onToggle}
          className="tap flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-2xl pr-2 text-left">{body}</button>}
      {estimatedPrice !== undefined && estimatedPrice !== null && (
        <span className="shop-row-price shrink-0 px-1" aria-label={`Estimated price ${estimatedPrice}`}>
          {estimatedPrice}
        </span>
      )}
      <button type="button" aria-expanded={open} aria-controls={panelId} aria-label={`Details for ${line.name}`}
        onClick={() => setOpen((value) => !value)}
        className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted">
        <MoreHorizontal size={18} aria-hidden="true" /></button>
      {onDelete && <button type="button" aria-label={`Remove ${line.name}`} disabled={busy} onClick={onDelete}
        className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted">
        <X size={18} aria-hidden="true" /></button>}
    </div>
    {pantryCheck && <Notice tone="attention" className="mb-2"
      title={<>Pantry check<span className="sr-only"> for {line.name}</span></>}
      action={canCheckPantry ? {
        label: "Check pantry",
        ariaLabel: `Confirm or update pantry stock for ${line.name}`,
        onClick: handleCheckPantry,
      } : undefined}>
      {pantryCheck.prompt}
    </Notice>}
    <DisclosurePanel id={panelId} open={open} keepMounted={false} className="pb-2 pl-9"><div className="flex flex-col gap-2">
      {hasRecall && <RecallDetail alerts={recalls} />}
      {section && <div className="flex items-center justify-between gap-2">
        <span id={`${panelId}-section`} className="text-caption text-muted">Section</span>
        <GlassSelect aria-label={`Section for ${line.name}`} aria-describedby={`${panelId}-section`}
          value={section.current} onChange={(value) => section.onMove(value as Aisle)}
          options={AISLES.map((row) => ({ value: row.id, label: row.label }))} />
      </div>}
      {store && <div className="flex items-center justify-between gap-2">
        <span id={`${panelId}-store`} className="text-caption text-muted">Store</span>
        <GlassSelect aria-label={`Store for ${line.name}`} aria-describedby={`${panelId}-store`}
          value={store.current} onChange={(value) => store.onMove(value === "" ? null : value)}
          options={store.options} />
      </div>}
      <ShoppingLineCard line={line} showBought={false} focusStock={focusStock}
        selected={selected} onSelectedChange={onSelectedChange} onPatch={onPatch}
        onConfirmPantry={onConfirmPantry} /></div></DisclosurePanel>
  </li>;
}

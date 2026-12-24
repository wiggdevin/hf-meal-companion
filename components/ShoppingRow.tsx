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
import { netGrams } from "@/lib/shopping/shared";
import type { ShoppingLine } from "@/lib/shopping/types";

export function rowMeta(line: ShoppingLine): string | null {
  const grams = netGrams(line);
  const meals = new Set(line.sources.map((s) => `${s.localDate}:${s.slotId}`)).size;
  const parts = [
    grams === null ? (isCookedUnknownRaw(line) ? "Raw weight unknown" : null) : `${displayAmount(grams)} g`,
    meals === 0 ? null : `for ${meals} meal${meals === 1 ? "" : "s"}`,
    line.note,
  ].filter((p): p is string => !!p);
  return parts.length ? parts.join(" · ") : null;
}

export default function ShoppingRow({
  line, checked, busy = false, byWeek = false, onToggle, onDelete, onPatch,
  onConfirmPantry, pantryGrams, onCheckPantry, selected, onSelectedChange, section, store, recalls, estimatedPrice,
}: {
  line: ShoppingLine; checked: boolean; busy?: boolean; byWeek?: boolean;
  onToggle: () => void; onDelete?: () => void;
  onPatch?: (line: ShoppingLine, patch: ShoppingLinePatch) => Promise<void>;
  onConfirmPantry?: (line: ShoppingLine, grams: number) => Promise<void>;
  pantryGrams?: number | null; onCheckPantry?: () => void; selected?: boolean; onSelectedChange?: (selected: boolean) => void;
  section?: { current: Aisle; onMove: (section: Aisle) => void };
  store?: { current: string; options: { value: string; label: string }[]; onMove: (placeId: string | null) => void };
  recalls?: readonly RecallReportAlert[]; estimatedPrice?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [focusStock, setFocusStock] = useState(0);
  const panelId = `${useId().replace(/:/g, "")}-details`;
  const mark = line.ruleMark ?? null;
  const markLabel = mark ? `. ${RULE_MARK_LABEL[mark.verdict]}: ${ruleMarkReason(mark)}` : "";
  const status = byWeek ? (checked ? "Bought this week" : "Tick by week below") : null;
  const details = [status, rowMeta(line)].filter(Boolean).join(" · ");
  const hasRecall = !!recalls?.length;
  const pantryCheck = line.pantryCheck ?? null;
  const canConfirmLocally = Boolean(line.identity && onConfirmPantry);
  const body = <>
    <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${checked ? "bg-selected text-on-selected" : "well"}`}>
      {checked && <Check size={15} strokeWidth={2.4} />}
    </span>
    <span className="flex min-w-0 flex-col">
      <span className={`truncate text-body ${checked ? "text-muted line-through" : "font-medium text-charcoal"}`}>{line.name}</span>
      {(details || mark || hasRecall) && <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <RuleMark mark={mark} variant="tag" />{hasRecall && <RecallTag />}
        {details && <span className="min-w-0 truncate text-tiny text-muted">{details}</span>}
      </span>}
    </span>
  </>;

  return <li className="flex flex-col" data-line-id={line.id}>
    <div className="flex min-h-12 items-center gap-1">
      {byWeek ? <div className="flex min-h-12 min-w-0 flex-1 items-center gap-3 pr-2">{body}</div>
        : <button type="button" role="checkbox" aria-checked={checked} disabled={busy}
          aria-label={`${line.name}, ${checked ? "in cart" : "to buy"}${markLabel}${hasRecall ? ". Recall report, see details" : ""}`}
          onClick={onToggle} className="tap flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-2xl pr-2 text-left">{body}</button>}
      {estimatedPrice != null && <span className="shop-row-price shrink-0 px-1" aria-label={`Estimated price ${estimatedPrice}`}>{estimatedPrice}</span>}
      <button type="button" aria-expanded={open} aria-controls={panelId} aria-label={`Details for ${line.name}`}
        onClick={() => setOpen((v) => !v)} className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted">
        <MoreHorizontal size={18} aria-hidden="true" />
      </button>
      {onDelete && <button type="button" aria-label={`Remove ${line.name}`} disabled={busy} onClick={onDelete}
        className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted"><X size={18} aria-hidden="true" /></button>}
    </div>
    {pantryCheck && <Notice tone="attention" className="mb-2" title={<>Pantry check<span className="sr-only"> for {line.name}</span></>}
      action={onCheckPantry || canConfirmLocally ? {
        label: "Check pantry", ariaLabel: `Confirm or update pantry stock for ${line.name}`,
        onClick: () => { if (onCheckPantry) onCheckPantry(); else { setOpen(true); setFocusStock((c) => c + 1); } },
      } : undefined}>{pantryCheck.prompt}</Notice>}
    <DisclosurePanel id={panelId} open={open} keepMounted={false} className="pb-2 pl-9"><div className="flex flex-col gap-2">
      {hasRecall && <RecallDetail alerts={recalls} />}
      {section && <div className="flex items-center justify-between gap-2">
        <span id={`${panelId}-section`} className="text-caption text-muted">Section</span>
        <GlassSelect aria-label={`Section for ${line.name}`} aria-describedby={`${panelId}-section`} value={section.current}
          onChange={(v) => section.onMove(v as Aisle)} options={AISLES.map((r) => ({ value: r.id, label: r.label }))} />
      </div>}
      {store && <div className="flex items-center justify-between gap-2">
        <span id={`${panelId}-store`} className="text-caption text-muted">Store</span>
        <GlassSelect aria-label={`Store for ${line.name}`} aria-describedby={`${panelId}-store`} value={store.current}
          onChange={(v) => store.onMove(v === "" ? null : v)} options={store.options} />
      </div>}
      <ShoppingLineCard line={line} showBought={false} focusStock={focusStock} selected={selected}
        onSelectedChange={onSelectedChange} onPatch={onPatch} onConfirmPantry={onConfirmPantry} pantryGrams={pantryGrams} />
    </div></DisclosurePanel>
  </li>;
}

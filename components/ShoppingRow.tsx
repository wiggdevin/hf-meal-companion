"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, MoreHorizontal } from "lucide-react";
import Button from "@/components/ui/Button";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import GlassSelect from "@/components/ui/GlassSelect";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import { RecallDetail, RecallTag } from "@/components/shopping/RecallReport";
import { errMsg } from "@/components/shopping/shared";
import { AISLES, type Aisle } from "@/lib/foods/aisle";
import { RULE_MARK_LABEL, ruleMarkReason } from "@/lib/rule-mark";
import type { ShoppingLinePatch } from "@/lib/shopping/contracts";
import { RECIPE_SLOT } from "@/lib/shopping/labels";
import { isCookedUnknownRaw } from "@/lib/shopping/purchase-form";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import { netGrams } from "@/lib/shopping/shared";
import type { ShoppingLine } from "@/lib/shopping/types";
import { gramsText } from "@/lib/shopping/week/foods";

export function rowMeta(line: ShoppingLine, metric = true): string | null {
  const grams = netGrams(line);
  // A row with amounts says its meals in its note.
  const meals = new Set(line.sources.filter((s) => s.slotId !== RECIPE_SLOT && !s.amount).map((s) => `${s.localDate}:${s.slotId}`)).size;
  const parts = [
    grams === null ? (isCookedUnknownRaw(line) ? "Raw weight unknown" : null) : grams <= 0 ? "You have enough" : gramsText(grams, metric),
    meals === 0 ? null : `for ${meals} meal${meals === 1 ? "" : "s"}`,
    line.note,
  ].filter((p): p is string => !!p);
  return parts.length ? parts.join(" · ") : null;
}

export type ShoppingRowProps = {
  line: ShoppingLine; checked: boolean; onToggle: () => void; onRemove?: () => void;
  onPatch?: (line: ShoppingLine, patch: ShoppingLinePatch) => Promise<void>;
  onConfirmPantry?: (line: ShoppingLine, grams: number) => Promise<void>;
  /** What the kitchen holds now. The line itself knows only the part this list uses. */
  pantryGrams?: number | null; onCheckPantry?: () => void;
  section?: { current: Aisle; onMove: (section: Aisle) => void };
  recalls?: readonly RecallReportAlert[]; metric?: boolean;
};

/** One box and its button: it keeps what was typed until the saved value changes. */
function SaveField({ label, value, numeric = false, focus = 0, button, onSave }: {
  label: string; value: string; numeric?: boolean; focus?: number; button: string; onSave: (value: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState({ base: value, text: value });
  const [status, setStatus] = useState<"idle" | "pending" | "success">("idle"), [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null), tapped = useRef(false);
  /** The button is switched off while it saves and after: a keyboard user goes back to the box, a tap opens no keyboard. */
  const keepFocus = (form: HTMLFormElement) => {
    const at = document.activeElement;
    if (!tapped.current && (at === document.body || (at instanceof HTMLButtonElement && form.contains(at)))) input.current?.focus({ preventScroll: true });
  };
  useEffect(() => { if (focus > 0) input.current?.focus(); }, [focus]);
  const text = draft.base === value ? draft.text : value;
  const usable = numeric ? text !== "" && Number.isFinite(Number(text)) && Number(text) >= 0 : text !== value;
  return <form className="flex flex-col gap-1" onClickCapture={(e) => { tapped.current = e.detail > 0; }} onSubmit={(e) => {
    e.preventDefault(); if (!usable || status === "pending") return;
    setStatus("pending"); setError(null);
    const form = e.currentTarget;
    void onSave(text).then(() => { setStatus("success"); keepFocus(form); },
      (c) => { setStatus("idle"); setError(errMsg(c, "That did not save. Try again.")); keepFocus(form); });
  }}>
    <span className="flex items-end gap-2">
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-caption text-muted">{label}
        <input ref={input} className="well min-h-11 w-full px-3 text-body text-charcoal" value={text} maxLength={500}
          {...(numeric ? { type: "number", min: 0, step: "any", inputMode: "decimal" as const } : {})}
          onChange={(e) => { setStatus("idle"); setDraft({ base: value, text: e.target.value }); }} /></label>
      <Button type="submit" status={status} confirmLabel="Saved" disabled={!usable} aria-label={button === "Save" ? `Save ${label.toLowerCase()}` : undefined}>{button}</Button>
    </span>
    {error && <span role="alert" className="text-caption text-alert">{error}</span>}
  </form>;
}

export default function ShoppingRow({
  line, checked, onToggle, onRemove, onPatch, onConfirmPantry, pantryGrams, onCheckPantry, section, recalls, metric,
}: ShoppingRowProps) {
  const [open, setOpen] = useState(false), [focusStock, setFocusStock] = useState(0);
  const panelId = `${useId().replace(/:/g, "")}-details`, mark = line.ruleMark ?? null, details = rowMeta(line, metric);
  const hasRecall = !!recalls?.length, pantryCheck = line.pantryCheck ?? null, canConfirm = Boolean(line.identity && onConfirmPantry);
  const markLabel = mark ? `. ${RULE_MARK_LABEL[mark.verdict]}: ${ruleMarkReason(mark)}` : "";
  const stock = (pantryGrams !== undefined ? pantryGrams
    : line.confirmedStockGrams || (line.pantryCheck?.staleGrams ?? line.confirmedStockGrams))?.toString() ?? "";

  return <li className="flex flex-col" data-line-id={line.id}>
    <div className="flex min-h-12 items-center gap-1">
      <button type="button" role="checkbox" aria-checked={checked} onClick={onToggle}
        aria-describedby={details ? `${panelId}-meta` : undefined}
        aria-label={`${line.name}, ${checked ? "in cart" : "to buy"}${markLabel}${hasRecall ? ". Recall report, see details" : ""}`}
        className="tap flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-2xl pr-2 text-left">
        <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${checked ? "bg-selected text-on-selected" : "well"}`}>
          {checked && <Check size={15} strokeWidth={2.4} />}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className={`truncate text-body ${checked ? "text-muted line-through" : "font-medium text-charcoal"}`}>{line.name}</span>
          {(details || mark || hasRecall) && <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <RuleMark mark={mark} variant="tag" />{hasRecall && <RecallTag />}
            {details && <span id={`${panelId}-meta`} className="min-w-0 truncate text-tiny text-muted">{details}</span>}
          </span>}
        </span>
      </button>
      <button type="button" aria-expanded={open} aria-controls={panelId} aria-label={`Details for ${line.name}`}
        onClick={() => setOpen((v) => !v)} className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted">
        <MoreHorizontal size={18} aria-hidden="true" />
      </button>
    </div>
    {pantryCheck && <Notice tone="attention" className="mb-2" title={<>Pantry check<span className="sr-only"> for {line.name}</span></>}
      action={onCheckPantry || canConfirm ? {
        label: "Check pantry", ariaLabel: `Confirm or update pantry stock for ${line.name}`,
        onClick: () => { if (onCheckPantry) onCheckPantry(); else { setOpen(true); setFocusStock((c) => c + 1); } },
      } : undefined}>{pantryCheck.prompt}</Notice>}
    <DisclosurePanel id={panelId} open={open} keepMounted={false} className="flex flex-col gap-3 pb-3 pl-9">
      <RuleMark mark={mark} className="flex-wrap" />
      {hasRecall && <RecallDetail alerts={recalls} />}
      {section && <div className="flex items-center justify-between gap-2">
        <span id={`${panelId}-section`} className="text-caption text-muted">Section</span>
        <GlassSelect aria-label={`Section for ${line.name}`} aria-describedby={`${panelId}-section`} value={section.current}
          onChange={(v) => section.onMove(v as Aisle)} options={AISLES.map((r) => ({ value: r.id, label: r.label }))} />
      </div>}
      {onPatch && line.origin === "manual" && <SaveField label="Name" value={line.name} button="Save"
        onSave={(name) => (name.trim() ? onPatch(line, { name: name.trim() }) : Promise.reject(new Error("Type a name first.")))} />}
      {onPatch && <SaveField label="Note" value={line.note ?? ""} button="Save" onSave={(note) => onPatch(line, { note: note || null })} />}
      {canConfirm && <SaveField label="Have already (grams)" numeric value={stock} focus={focusStock} button="Confirm"
        onSave={(grams) => onConfirmPantry!(line, Number(grams))} />}
      {onRemove && <Button variant="tertiary" className="self-start" aria-label={`Remove ${line.name}`} onClick={onRemove}>Remove</Button>}
    </DisclosurePanel>
  </li>;
}

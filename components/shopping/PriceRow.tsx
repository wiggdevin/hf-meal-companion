"use client";

import { useId, useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import GlassSelect from "@/components/ui/GlassSelect";
import { formatMoney } from "@/lib/shopping/labels";
import { VALID_BASIS_UNITS, type PriceBookQuote, type QuoteBasis } from "@/lib/shopping/pricing";
import { unitFor, type PriceDraft } from "@/lib/shopping/shop-mode";

const BASIS_LABEL: Record<QuoteBasis, string> = { package: "Package", per_weight: "By weight", each: "Each" };
const UNIT_LABEL: Record<string, string> = { g: "g", kg: "kg", oz: "oz", lb: "lb", ml: "ml", l: "l", fl_oz: "fl oz", each: "each" };

export type PriceRowStatus = "editing" | "saving" | "failed";

/** "Last $4.50 for 1 kg at Corner Market, 3 Dec": what the row started from and where it came from. */
function lastWords(quote: PriceBookQuote): string {
  const amount = formatMoney(quote.amount, quote.currency);
  const per = quote.basis === "each" ? "each"
    : `${quote.basis === "per_weight" ? "per" : "for"} ${quote.quantity} ${UNIT_LABEL[quote.unit] ?? quote.unit}`;
  const day = new Date(`${quote.observedAt.slice(0, 10)}T12:00:00Z`)
    .toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `Last ${amount} ${per}${quote.storeName ? ` at ${quote.storeName}` : ""}, ${day}`;
}

/**
 * The price row that opens under a ticked line in Shop mode (D11). It never blocks the tick: the
 * line is already in the cart. Save or Skip closes it; a failed save stays open as "Not saved" with
 * a Retry and the typed values. With no currency on the list, it asks for one first.
 */
export default function PriceRow({ name, draft, status, problem, currency, last, onDelete, onChange, onSave, onSkip,
  onSetCurrency }: {
  name: string; draft: PriceDraft; status: PriceRowStatus; problem?: string | null;
  currency: string | null;
  /** The saved price the row started from; `stale`: older than 30 days, left out of totals. */
  last?: { quote: PriceBookQuote; stale: boolean } | null;
  /** Deletes `last` (a price typed wrong). */
  onDelete?: () => Promise<void>;
  onChange: (draft: PriceDraft) => void; onSave: () => void; onSkip: () => void;
  onSetCurrency?: (currency: string) => Promise<void>;
}) {
  const id = useId().replace(/:/g, "");
  const [code, setCode] = useState("");
  const [currencyBusy, setCurrencyBusy] = useState(false);
  const [currencyError, setCurrencyError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const saving = status === "saving";
  if (!currency) {
    const valid = /^[A-Z]{3}$/.test(code);
    return <div role="group" aria-label={`Price for ${name}`} className="flex flex-col gap-2 rounded-2xl border border-hairline p-3">
      <Field id={`${id}-currency`} label="Currency for this list" value={code} maxLength={3}
        autoCapitalize="characters" autoComplete="off" hint="The 3-letter code on your receipt, like USD."
        error={currencyError}
        onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z]/g, ""))} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={!valid || currencyBusy || !onSetCurrency} onClick={() => {
          if (!onSetCurrency) return;
          setCurrencyBusy(true); setCurrencyError(null);
          void onSetCurrency(code).catch((cause) => setCurrencyError(cause instanceof Error ? cause.message
            : "The currency didn't save. Try again.")).finally(() => setCurrencyBusy(false));
        }}>{currencyBusy ? "Saving…" : "Save currency"}</Button>
        <Button variant="quiet" onClick={onSkip}>Skip</Button>
      </div>
    </div>;
  }
  const units = VALID_BASIS_UNITS[draft.basis];
  // A form, so a phone's Return or Done saves at once.
  return <form role="group" aria-label={`Price for ${name}`} aria-busy={saving || undefined}
    onSubmit={(event) => { event.preventDefault(); if (!saving) onSave(); }}
    className="flex flex-col gap-2 rounded-2xl border border-hairline p-3">
    {last && <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="m-0 text-tiny text-muted">{lastWords(last.quote)}
        {last.stale && " · over 30 days old, not counted in totals"}</p>
      {onDelete && <Button variant="quiet" disabled={saving || deleting} onClick={() => {
        setDeleting(true);
        void onDelete().finally(() => setDeleting(false));
      }}>{deleting ? "Deleting…" : "Delete this price"}</Button>}
    </div>}
    <div className="grid grid-cols-2 gap-2">
      <Field id={`${id}-amount`} label={`Price (${currency})`} inputMode="decimal" autoComplete="off"
        value={draft.amount} disabled={saving} onChange={(event) => onChange({ ...draft, amount: event.target.value })} />
      <Field id={`${id}-quantity`} label={draft.basis === "per_weight" ? "Per" : "For"} inputMode="decimal"
        autoComplete="off" value={draft.quantity} disabled={saving || draft.basis === "each"}
        onChange={(event) => onChange({ ...draft, quantity: event.target.value })} />
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <GlassSelect aria-label="Priced by" value={draft.basis} disabled={saving}
        options={(Object.keys(BASIS_LABEL) as QuoteBasis[]).map((basis) => ({ value: basis, label: BASIS_LABEL[basis] }))}
        onChange={(value) => {
          const basis = value as QuoteBasis;
          onChange({ ...draft, basis, unit: unitFor(basis, draft.unit), quantity: basis === "each" ? "1" : draft.quantity });
        }} />
      {units.length > 1 && <GlassSelect aria-label="Unit" value={draft.unit} disabled={saving}
        options={units.map((unit) => ({ value: unit, label: UNIT_LABEL[unit] }))}
        onChange={(value) => onChange({ ...draft, unit: unitFor(draft.basis, value as PriceDraft["unit"]) })} />}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {status === "failed" && <span role="status" className="text-caption text-alert">Not saved</span>}
      <Button type="submit" variant="primary" disabled={saving}>
        {saving ? "Saving…" : status === "failed" ? "Retry" : "Save"}</Button>
      <Button variant="quiet" disabled={saving} onClick={onSkip}>Skip</Button>
    </div>
    {problem && <p role="alert" className="m-0 text-tiny text-alert">{problem}</p>}
  </form>;
}

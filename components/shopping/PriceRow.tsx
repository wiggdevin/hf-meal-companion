"use client";
import { useId, useState } from "react";
import { errMsg } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import GlassSelect from "@/components/ui/GlassSelect";
import { formatMoney } from "@/lib/shopping/labels";
import { VALID_BASIS_UNITS, type PriceBookQuote, type QuoteBasis } from "@/lib/shopping/pricing";
import { unitFor, type PriceDraft } from "@/lib/shopping/shop-mode";

const BASIS_LABEL: Record<QuoteBasis, string> = { package: "Package", per_weight: "By weight", each: "Each" };
const UNIT_LABEL: Record<string, string> = { g: "g", kg: "kg", oz: "oz", lb: "lb", ml: "ml", l: "l", fl_oz: "fl oz", each: "each" };
export type PriceRowStatus = "editing" | "saving" | "failed";
const lastWords = (q: PriceBookQuote) => `Last ${formatMoney(q.amount, q.currency)} ${
  q.basis === "each" ? "each" : `${q.basis === "per_weight" ? "per" : "for"} ${q.quantity} ${UNIT_LABEL[q.unit] ?? q.unit}`
}${q.storeName ? ` at ${q.storeName}` : ""}, ${new Date(`${q.observedAt.slice(0, 10)}T12:00:00Z`)
  .toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`;

/** Non-blocking price entry row shown under a ticked Shop-mode item. */
export default function PriceRow({ name, draft, status, problem, currency, last, onDelete, onChange, onSave, onSkip,
  onSetCurrency }: {
  name: string; draft: PriceDraft; status: PriceRowStatus; problem?: string | null; currency: string | null;
  last?: { quote: PriceBookQuote; stale: boolean } | null; onDelete?: () => Promise<void>;
  onChange: (draft: PriceDraft) => void; onSave: () => void; onSkip: () => void;
  onSetCurrency?: (currency: string) => Promise<void>;
}) {
  const id = useId().replace(/:/g, ""); const [code, setCode] = useState("");
  const [curBusy, setCurBusy] = useState(false); const [curErr, setCurErr] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false); const saving = status === "saving";
  if (!currency) return (
    <div className="flex flex-col gap-2 rounded-2xl border border-hairline p-3" role="group" aria-label={`Price for ${name}`}>
      <Field id={`${id}-currency`} label="Currency for this list" value={code} maxLength={3}
        autoCapitalize="characters" autoComplete="off" hint="The 3-letter code on your receipt, like USD." error={curErr}
        onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={!/^[A-Z]{3}$/.test(code) || curBusy || !onSetCurrency} onClick={() => {
          if (!onSetCurrency) return; setCurBusy(true); setCurErr(null);
          void onSetCurrency(code).catch((c) => setCurErr(errMsg(c, "The currency didn't save. Try again.")))
            .finally(() => setCurBusy(false));
        }}>{curBusy ? "Saving…" : "Save currency"}</Button><Button variant="quiet" onClick={onSkip}>Skip</Button></div></div>
  );
  const units = VALID_BASIS_UNITS[draft.basis];
  return <form role="group" aria-label={`Price for ${name}`} aria-busy={saving || undefined}
    onSubmit={(e) => { e.preventDefault(); if (!saving) onSave(); }}
    className="flex flex-col gap-2 rounded-2xl border border-hairline p-3">
    {last && <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="m-0 text-tiny text-muted">{lastWords(last.quote)}{last.stale && " · over 30 days old, not counted in totals"}</p>
      {onDelete && <Button variant="quiet" disabled={saving || deleting} onClick={() => {
        setDeleting(true); void onDelete().finally(() => setDeleting(false));
      }}>{deleting ? "Deleting…" : "Delete this price"}</Button>}
    </div>}
    <div className="grid grid-cols-2 gap-2">
      <Field id={`${id}-amount`} label={`Price (${currency})`} inputMode="decimal" autoComplete="off"
        value={draft.amount} disabled={saving} onChange={(e) => onChange({ ...draft, amount: e.target.value })} />
      <Field id={`${id}-quantity`} label={draft.basis === "per_weight" ? "Per" : "For"} inputMode="decimal" autoComplete="off"
        value={draft.quantity} disabled={saving || draft.basis === "each"} onChange={(e) => onChange({ ...draft, quantity: e.target.value })} />
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <GlassSelect aria-label="Priced by" value={draft.basis} disabled={saving}
        options={(Object.keys(BASIS_LABEL) as QuoteBasis[]).map((b) => ({ value: b, label: BASIS_LABEL[b] }))}
        onChange={(v) => { const b = v as QuoteBasis; onChange({ ...draft, basis: b, unit: unitFor(b, draft.unit),
          quantity: b === "each" ? "1" : draft.quantity }); }} />
      {units.length > 1 && <GlassSelect aria-label="Unit" value={draft.unit} disabled={saving}
        options={units.map((u) => ({ value: u, label: UNIT_LABEL[u] }))}
        onChange={(v) => onChange({ ...draft, unit: unitFor(draft.basis, v as PriceDraft["unit"]) })} />}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {status === "failed" && <span role="status" className="text-caption text-alert">Not saved</span>}
      <Button type="submit" variant="primary" disabled={saving}>{saving ? "Saving…" : status === "failed" ? "Retry" : "Save"}</Button>
      <Button variant="quiet" disabled={saving} onClick={onSkip}>Skip</Button>
    </div>
    {problem && <p role="alert" className="m-0 text-tiny text-alert">{problem}</p>}
  </form>;
}

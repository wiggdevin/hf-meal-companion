"use client";
import { useState } from "react";
import Sheet from "@/components/Sheet";
import PriceModeSelector from "@/components/shopping/PriceModeSelector";
import { BudgetPresetChips, CurrencyChips, useBusyError } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { buildBudgetSummary, formatDelta } from "@/lib/shopping/budget-summary";
import { formatMoney, shoppingRange } from "@/lib/shopping/labels";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import type { PriceMode, ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";

export type BudgetSheetProps = {
  period: ShoppingPeriod; lines: readonly ShoppingLine[]; windows?: readonly ShoppingPurchaseWindow[];
  prices: PriceBookState; readComplete: boolean; today: string;
  onSetBudget?: (amount: number | null) => Promise<void>; onSetCurrency?: (currency: string) => Promise<void>;
  onSetPriceMode?: (mode: PriceMode) => Promise<void>; onSelectLine?: (lineId: string) => void; onClose: () => void;
};

/** Weekly budget sheet: target presets/custom input, 3-mode comparison, currency, and top cost drivers. */
export default function BudgetSheet({
  period, lines, windows = [], prices, readComplete, today, onSetBudget, onSetCurrency, onSetPriceMode, onSelectLine, onClose,
}: BudgetSheetProps) {
  const [text, setText] = useState(period.budgetAmount === null ? "" : String(period.budgetAmount));
  const { busy, error, setError, run } = useBusyError();
  const s = buildBudgetSummary({ period, lines, windows, quotes: prices.status === "ready" ? prices.quotes : [], asOf: today, readComplete });
  const saveTarget = (amount: number | null) => onSetBudget && !busy
    ? void run(async () => { await onSetBudget(amount); setText(amount === null ? "" : String(amount)); },
      "Could not save budget. Try again.") : undefined;
  const saveCustom = () => {
    const raw = text.trim(); if (!raw) { saveTarget(null); return; }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) { setError("Enter a valid amount, like 120."); return; }
    saveTarget(Math.round(n * 100) / 100);
  };
  return <Sheet title="Weekly budget" subtitle={shoppingRange(period.startDate, period.endDate)} onClose={onClose}>
    <div className="flex flex-col gap-4">
      {error && <Notice tone="error" title={error} />}
        <div className="flex flex-col gap-2"><h3 className="m-0 text-caption font-semibold text-charcoal">Target budget</h3>
          <BudgetPresetChips selected={period.budgetAmount} currency={period.currency ?? "USD"}
            disabled={busy || !onSetBudget} label="Target budget presets" onPick={saveTarget} />
          {onSetBudget && <div className="flex items-end gap-2">
            <Field id="budget-sheet-custom" label="Custom target" inputMode="decimal" placeholder="e.g. 110"
              value={text} onChange={(e) => { setText(e.target.value); setError(null); }} />
            <Button type="button" variant="primary" disabled={busy} onClick={saveCustom}>Save</Button>
            {period.budgetAmount !== null && <Button type="button" variant="tertiary" disabled={busy}
              onClick={() => saveTarget(null)}>Clear</Button>}</div>}</div>
        <div className="flex flex-col gap-2"><h3 className="m-0 text-caption font-semibold text-charcoal">Price mode comparison</h3>
          <PriceModeSelector value={period.priceMode} disabled={busy || !onSetPriceMode} deltas={s.modeDeltas}
            currency={s.currency} onChange={(m) => { if (onSetPriceMode && !busy)
              void run(() => onSetPriceMode(m), "Could not save price mode. Try again."); }} />
          {s.estimatedTotal !== null && <ul className="m-0 flex list-none flex-col gap-1 p-0 text-tiny text-muted" aria-label="Mode totals">
            {s.modeDeltas.map((r) => <li key={r.mode} className="flex items-center justify-between gap-2"><span>{r.label}</span>
              <span className="numeral">{r.total !== null ? formatMoney(r.total, s.currency) : "—"} (
                {formatDelta(r.delta, r.same, s.currency)})</span></li>)}</ul>}</div>
        {onSetCurrency && <div className="flex flex-col gap-2"><h3 className="m-0 text-caption font-semibold text-charcoal">Currency</h3>
          <CurrencyChips value={period.currency} disabled={busy} label="List currency"
            onPick={(c) => { if (!busy) void run(() => onSetCurrency(c), "Could not save currency. Try again."); }} /></div>}
        <div className="flex flex-col gap-2"><h3 className="m-0 text-caption font-semibold text-charcoal">Lines that move the total most</h3>
          {!s.topDrivers.length ? <p className="m-0 text-tiny text-muted">Add prices to see which items move the total most.</p>
            : <ul className="shop-divided-list m-0 flex list-none flex-col gap-2 p-0" aria-label="Top cost drivers">
              {s.topDrivers.map((d) => <li key={d.lineId} className="flex min-h-11 items-center justify-between gap-2">
                <div className="flex min-w-0 flex-col"><span className="truncate text-caption font-medium text-charcoal">{d.name}</span>
                  <span className="text-tiny text-muted">{d.sharePct}% of priced total</span></div>
                <div className="flex items-center gap-2">
                  <span className="numeral text-caption font-semibold text-charcoal">{formatMoney(d.amount, s.currency)}</span>
                  {onSelectLine && <Button type="button" variant="quiet" size="sm"
                    onClick={() => { onSelectLine(d.lineId); onClose(); }}>View</Button>}</div></li>)}</ul>}</div>
    </div>
  </Sheet>;
}

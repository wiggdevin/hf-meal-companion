"use client";

import { useState } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import PriceModeSelector from "@/components/shopping/PriceModeSelector";
import { CURRENCIES } from "@/components/shopping/build/StepBudget";
import { BUDGET_PRESETS, buildBudgetSummary, formatDelta } from "@/lib/shopping/budget-summary";
import { formatMoney, shoppingRange } from "@/lib/shopping/labels";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import type { PriceMode, ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";

export type BudgetSheetProps = {
  period: ShoppingPeriod;
  lines: readonly ShoppingLine[];
  windows?: readonly ShoppingPurchaseWindow[];
  prices: PriceBookState;
  readComplete: boolean;
  today: string;
  onSetBudget?: (amount: number | null) => Promise<void>;
  onSetCurrency?: (currency: string) => Promise<void>;
  onSetPriceMode?: (mode: PriceMode) => Promise<void>;
  onSelectLine?: (lineId: string) => void;
  onClose: () => void;
};

/**
 * Budget detail sheet (Blueprint §3.6): target presets & custom input, 3-mode delta selector
 * (Save money / Balanced / Premium), currency chips, and top 3 cost-driver lines.
 */
export default function BudgetSheet({
  period,
  lines,
  windows = [],
  prices,
  readComplete,
  today,
  onSetBudget,
  onSetCurrency,
  onSetPriceMode,
  onSelectLine,
  onClose,
}: BudgetSheetProps) {
  const [customText, setCustomText] = useState(period.budgetAmount === null ? "" : String(period.budgetAmount));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const summary = buildBudgetSummary({
    period,
    lines,
    windows,
    quotes: prices.status === "ready" ? prices.quotes : [],
    asOf: today,
    readComplete,
  });

  const displayCurrency = period.currency ?? "USD";

  async function saveTarget(amount: number | null) {
    if (!onSetBudget || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSetBudget(amount);
      setCustomText(amount === null ? "" : String(amount));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save budget. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveCustom() {
    const trimmed = customText.trim();
    if (!trimmed) {
      await saveTarget(null);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) {
      setError("Enter a valid amount, like 120.");
      return;
    }
    await saveTarget(Math.round(parsed * 100) / 100);
  }

  async function pickCurrency(code: string) {
    if (!onSetCurrency || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSetCurrency(code);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save currency. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function pickMode(mode: PriceMode) {
    if (!onSetPriceMode || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSetPriceMode(mode);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save price mode. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title="Weekly budget"
      subtitle={shoppingRange(period.startDate, period.endDate)}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        {error && <Notice tone="error" title={error} />}

        <div className="flex flex-col gap-2">
          <h3 className="m-0 text-caption font-semibold text-charcoal">Target budget</h3>
          <div className="pill-in flex flex-wrap gap-1" role="group" aria-label="Target budget presets">
            {BUDGET_PRESETS.map((preset) => (
              <Chip
                key={preset}
                selected={period.budgetAmount === preset}
                disabled={busy || !onSetBudget}
                onClick={() => void saveTarget(preset)}
              >
                {formatMoney(preset, displayCurrency).replace(/\.00$/, "")}
              </Chip>
            ))}
          </div>
          {onSetBudget && (
            <div className="flex items-end gap-2">
              <Field
                id="budget-sheet-custom"
                label="Custom target"
                inputMode="decimal"
                placeholder="e.g. 110"
                value={customText}
                onChange={(event) => {
                  setCustomText(event.target.value);
                  setError(null);
                }}
              />
              <Button type="button" variant="primary" disabled={busy} onClick={() => void saveCustom()}>
                Save
              </Button>
              {period.budgetAmount !== null && (
                <Button type="button" variant="tertiary" disabled={busy} onClick={() => void saveTarget(null)}>
                  Clear
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="m-0 text-caption font-semibold text-charcoal">Price mode comparison</h3>
          <PriceModeSelector
            value={period.priceMode}
            disabled={busy || !onSetPriceMode}
            deltas={summary.modeDeltas}
            currency={summary.currency}
            onChange={(mode) => void pickMode(mode)}
          />
          {summary.estimatedTotal !== null && (
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-tiny text-muted" aria-label="Mode totals">
              {summary.modeDeltas.map((row) => (
                <li key={row.mode} className="flex items-center justify-between gap-2">
                  <span>{row.label}</span>
                  <span className="numeral">
                    {row.total !== null ? formatMoney(row.total, summary.currency) : "—"} (
                    {formatDelta(row.delta, row.same, summary.currency)})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {onSetCurrency && (
          <div className="flex flex-col gap-2">
            <h3 className="m-0 text-caption font-semibold text-charcoal">Currency</h3>
            <div className="pill-in flex flex-wrap gap-1" role="group" aria-label="List currency">
              {CURRENCIES.map((code) => (
                <Chip
                  key={code}
                  selected={period.currency === code}
                  disabled={busy}
                  onClick={() => void pickCurrency(code)}
                >
                  {code}
                </Chip>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <h3 className="m-0 text-caption font-semibold text-charcoal">Lines that move the total most</h3>
          {summary.topDrivers.length === 0 ? (
            <p className="m-0 text-tiny text-muted">Add prices to see which items move the total most.</p>
          ) : (
            <ul className="shop-divided-list m-0 flex list-none flex-col gap-2 p-0" aria-label="Top cost drivers">
              {summary.topDrivers.map((driver) => (
                <li
                  key={driver.lineId}
                  className="flex min-h-11 items-center justify-between gap-2"
                >
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-caption font-medium text-charcoal">{driver.name}</span>
                    <span className="text-tiny text-muted">{driver.sharePct}% of priced total</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="numeral text-caption font-semibold text-charcoal">
                      {formatMoney(driver.amount, summary.currency)}
                    </span>
                    {onSelectLine && (
                      <Button
                        type="button"
                        variant="quiet"
                        size="sm"
                        onClick={() => {
                          onSelectLine(driver.lineId);
                          onClose();
                        }}
                      >
                        View
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Sheet>
  );
}

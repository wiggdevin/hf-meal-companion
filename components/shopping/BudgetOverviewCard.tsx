"use client";

import { useState, type CSSProperties } from "react";
import { ChevronRight } from "lucide-react";
import Chip from "@/components/ui/Chip";
import Notice from "@/components/ui/Notice";
import { BUDGET_PRESETS, buildBudgetSummary } from "@/lib/shopping/budget-summary";
import { formatMoney } from "@/lib/shopping/labels";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";

export type BudgetOverviewCardProps = {
  period: ShoppingPeriod | null;
  lines: readonly ShoppingLine[];
  windows?: readonly ShoppingPurchaseWindow[];
  prices: PriceBookState;
  readComplete: boolean;
  today: string;
  onRetryPrices?: () => void;
  onOpenSheet: () => void;
  /** Quick preset tap when no budget target is set yet. */
  onQuickSetBudget?: (amount: number) => Promise<void>;
};

/**
 * Primary Card 2 on the List tab (Blueprint §3.6): `BUDGET · THIS WEEK` overline, est. total
 * against target, 3-state bar (under / near / over in attention colour + words, never alarm red),
 * priced-item coverage, and empty states ("Set a weekly budget" / "Add prices to see your total").
 */
export default function BudgetOverviewCard({
  period,
  lines,
  windows = [],
  prices,
  readComplete,
  today,
  onRetryPrices,
  onOpenSheet,
  onQuickSetBudget,
}: BudgetOverviewCardProps) {
  const [busyPreset, setBusyPreset] = useState<number | null>(null);
  const [presetError, setPresetError] = useState<string | null>(null);

  const labelTitle = period?.title?.trim() ? period.title.trim().toUpperCase() : "THIS WEEK";

  async function pickPreset(amount: number) {
    if (!onQuickSetBudget || busyPreset !== null) return;
    setBusyPreset(amount);
    setPresetError(null);
    try {
      await onQuickSetBudget(amount);
    } catch (cause) {
      setPresetError(cause instanceof Error ? cause.message : "Could not save budget. Try again.");
    } finally {
      setBusyPreset(null);
    }
  }

  return (
    <section className="shell" aria-label="Budget overview" data-primary-card="budget">
      <div className="surface flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="shop-budget-overline m-0">BUDGET · {labelTitle}</h2>
          {period && (
            <button
              type="button"
              onClick={onOpenSheet}
              aria-haspopup="dialog"
              className="tap inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-caption font-medium text-charcoal"
            >
              <span>Budget details</span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          )}
        </div>

        {prices.status === "off" ? (
          <p className="ground-muted m-0 text-sm">Store prices aren&apos;t available yet.</p>
        ) : prices.status === "loading" ? (
          <p role="status" className="ground-muted m-0 text-sm">Loading store prices…</p>
        ) : prices.status === "failed" ? (
          <Notice
            tone="error"
            title="Store prices did not load."
            action={onRetryPrices ? { label: "Retry", onClick: onRetryPrices } : undefined}
          />
        ) : !period ? (
          <p className="ground-muted m-0 text-sm">No list yet. Save a list on the List tab to see its budget.</p>
        ) : (() => {
          const summary = buildBudgetSummary({
            period,
            lines,
            windows,
            quotes: prices.quotes,
            asOf: today,
            readComplete,
          });
          const currency = summary.currency ?? "USD";

          return (
            <div className="flex flex-col gap-3">
              {summary.estimatedTotal !== null ? (
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="shop-budget-numeral text-numeral-lg text-charcoal">
                    {formatMoney(summary.estimatedTotal, summary.currency)}
                  </span>
                  {summary.target !== null && (
                    <span className="text-body text-muted">
                      / {formatMoney(summary.target, summary.currency)}
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  {summary.target !== null && (
                    <p className="shop-budget-numeral m-0 text-numeral-md text-charcoal">
                      Target {formatMoney(summary.target, summary.currency)}
                    </p>
                  )}
                  <p className="m-0 text-caption text-muted">Add prices to see your total</p>
                </div>
              )}

              {summary.target !== null && summary.estimatedTotal !== null && (
                <>
                  <div
                    className="shop-budget-bar"
                    role="progressbar"
                    aria-label="Budget progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={summary.pct}
                    aria-valuetext={summary.statusLabel}
                  >
                    <div
                      className="shop-budget-fill"
                      data-state={summary.barState}
                      style={{ "--budget-pct": `${summary.pct}%` } as CSSProperties}
                    />
                  </div>
                  <p className="shop-budget-status m-0 text-caption font-medium" data-state={summary.barState}>
                    {summary.statusLabel}
                  </p>
                </>
              )}

              {summary.target === null && (
                <div className="flex flex-col gap-2">
                  <p className="m-0 text-caption font-medium text-charcoal">Set a weekly budget</p>
                  {onQuickSetBudget && (
                    <div className="pill-in flex flex-wrap gap-1" role="group" aria-label="Weekly budget presets">
                      {BUDGET_PRESETS.map((preset) => (
                        <Chip
                          key={preset}
                          selected={false}
                          disabled={busyPreset !== null}
                          onClick={() => void pickPreset(preset)}
                        >
                          {formatMoney(preset, currency).replace(/\.00$/, "")}
                        </Chip>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <p className="m-0 text-tiny text-muted">
                {summary.coverageLabel}
                {!summary.readComplete ? " · list not fully read" : ""}
              </p>

              {presetError && <Notice tone="error" title={presetError} />}
            </div>
          );
        })()}
      </div>
    </section>
  );
}

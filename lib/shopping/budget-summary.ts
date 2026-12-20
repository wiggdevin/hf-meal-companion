// Budget overview calculations using priceList quotes with zero fabricated prices.
import { formatMoney } from "./labels";
import { normalizePriceMode, PRICE_MODE_OPTIONS, priceList, type PriceBookQuote, type PriceMode, type PriceSummary } from "./pricing";
import { money, plural } from "./shared";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "./types";

export const BUDGET_PRESETS = [60, 90, 120, 150] as const;
export type BudgetBarState = "under" | "near" | "over";
export type ModeDelta = { mode: PriceMode; label: string; total: number | null; pricedLines: number; delta: number | null; same: boolean };
export type TopCostDriver = { lineId: string; name: string; amount: number; sharePct: number };
export type BudgetSummary = {
  currency: string | null; priceMode: PriceMode; target: number | null; estimatedTotal: number | null;
  complete: boolean; pricedLines: number; requiredLines: number; unpricedLines: number;
  headroom: number | null; overBy: number | null; pct: number; barState: BudgetBarState;
  statusLabel: string; coverageLabel: string; modeDeltas: readonly ModeDelta[];
  topDrivers: readonly TopCostDriver[]; readComplete: boolean; priceSummary: PriceSummary | null;
};

export function formatDelta(delta: number | null, same: boolean, currency: string | null): string {
  if (same) return "same";
  if (delta === null) return "—";
  const abs = formatMoney(Math.abs(delta), currency);
  return delta < 0 ? `−${abs}` : `+${abs}`;
}

export function buildBudgetSummary(input: {
  period: (Pick<ShoppingPeriod, "currency" | "budgetAmount"> & { priceMode?: PriceMode }) | null;
  lines: readonly ShoppingLine[]; windows?: readonly ShoppingPurchaseWindow[];
  quotes: readonly PriceBookQuote[]; storeId?: string | null; asOf: string; readComplete: boolean;
}): BudgetSummary {
  const { period, lines, quotes, storeId, asOf, readComplete } = input;
  const windows = input.windows ?? [];
  const priceMode = normalizePriceMode(period?.priceMode);
  const baseDeltas = (cur: number | null, priced: number): ModeDelta[] =>
    PRICE_MODE_OPTIONS.map((o) => ({ mode: o.value, label: o.label, total: o.value === priceMode ? cur : null, pricedLines: o.value === priceMode ? priced : 0, delta: o.value === priceMode && cur !== null ? 0 : null, same: o.value === priceMode }));
  if (!period) {
    return {
      currency: null, priceMode, target: null, estimatedTotal: null, complete: false,
      pricedLines: 0, requiredLines: lines.length, unpricedLines: lines.length, headroom: null, overBy: null,
      pct: 0, barState: "under", statusLabel: "Save a list to see its budget", coverageLabel: "0 of 0 items priced",
      modeDeltas: baseDeltas(null, 0), topDrivers: [], readComplete, priceSummary: null,
    };
  }
  const { currency, budgetAmount: target } = period;
  const summary = priceList({ period, lines, windows, quotes, storeId, priceMode, asOf, readComplete });
  const estimatedTotal = currency !== null && summary.pricedLines > 0 ? summary.knownSubtotal : null;
  let headroom: number | null = null; let overBy: number | null = null; let pct = 0; let barState: BudgetBarState = "under";
  let statusLabel = target === null ? "Set a weekly budget" : "Add prices to see your total";
  if (estimatedTotal !== null && target !== null) {
    headroom = money(target - estimatedTotal);
    const ratio = target > 0 ? estimatedTotal / target : estimatedTotal > 0 ? 1 : 0;
    pct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
    if (estimatedTotal > target) { overBy = money(estimatedTotal - target); barState = "over"; statusLabel = `Over by ${formatMoney(overBy, currency)}`; }
    else if (target <= 0) statusLabel = "On target";
    else { barState = ratio >= 0.9 ? "near" : "under"; statusLabel = `${barState === "near" ? "Near budget · " : ""}${formatMoney(headroom, currency)} left`; }
  }
  const modeDeltas: ModeDelta[] = PRICE_MODE_OPTIONS.map((o) => {
    if (o.value === priceMode) return { mode: o.value, label: o.label, total: estimatedTotal, pricedLines: summary.pricedLines, delta: 0, same: true };
    const alt = priceList({ period, lines, windows, quotes, storeId, priceMode: o.value, asOf, readComplete });
    const total = currency !== null && alt.pricedLines > 0 ? alt.knownSubtotal : null;
    if (total === null || estimatedTotal === null) return { mode: o.value, label: o.label, total, pricedLines: alt.pricedLines, delta: null, same: total === estimatedTotal };
    const diff = money(total - estimatedTotal); const same = Math.abs(diff) < 0.005;
    return { mode: o.value, label: o.label, total, pricedLines: alt.pricedLines, delta: same ? 0 : diff, same };
  });
  const lineNames = new Map(lines.map((l) => [l.id, l.name]));
  const denom = estimatedTotal && estimatedTotal > 0 ? estimatedTotal : 1;
  const topDrivers = Object.entries(summary.lineCost).filter(([, e]) => e.knownAmount > 0)
    .map(([lineId, e]) => ({ lineId, name: lineNames.get(lineId) ?? "Item", amount: e.knownAmount, sharePct: Math.round((e.knownAmount / denom) * 100) }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name)).slice(0, 3);
  return {
    currency, priceMode, target, estimatedTotal, complete: summary.estimatedCheckoutAmount !== null,
    pricedLines: summary.pricedLines, requiredLines: summary.requiredLines, unpricedLines: summary.unpricedLines,
    headroom, overBy, pct, barState, statusLabel,
    coverageLabel: `${summary.pricedLines} of ${plural(summary.requiredLines, "item")} priced`,
    modeDeltas, topDrivers, readComplete, priceSummary: summary,
  };
}

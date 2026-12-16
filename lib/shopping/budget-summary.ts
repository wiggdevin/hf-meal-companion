/**
 * Budget overview and sheet calculations (Blueprint §3.6). Pure and I/O free.
 *
 * Uses existing `priceList` quotes with zero fabricated prices: when nothing is priced,
 * `estimatedTotal` is null (never $0). Mode deltas run `priceList` across Save money, Balanced,
 * and Premium over the same quotes and mark identical totals as `same: true`.
 */
import { formatMoney } from "./labels";
import {
  normalizePriceMode,
  PRICE_MODE_OPTIONS,
  priceList,
  type PriceBookQuote,
  type PriceMode,
  type PriceSummary,
} from "./pricing";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "./types";

export const BUDGET_PRESETS = [60, 90, 120, 150] as const;

export type BudgetBarState = "under" | "near" | "over";

export type ModeDelta = {
  mode: PriceMode;
  label: string;
  total: number | null;
  pricedLines: number;
  delta: number | null;
  same: boolean;
};

export type TopCostDriver = {
  lineId: string;
  name: string;
  amount: number;
  sharePct: number;
};

export type BudgetSummary = {
  currency: string | null;
  priceMode: PriceMode;
  target: number | null;
  /** Sum of priced lines when at least 1 line is priced in currency; null otherwise (never $0). */
  estimatedTotal: number | null;
  complete: boolean;
  pricedLines: number;
  requiredLines: number;
  unpricedLines: number;
  /** target - estimatedTotal (positive = left, negative = over), null if either is missing. */
  headroom: number | null;
  /** Positive overage when estimatedTotal > target, else null. */
  overBy: number | null;
  /** Fill percentage 0..100 for the budget bar. */
  pct: number;
  barState: BudgetBarState;
  /** Plain words accompanying the bar colour so state never relies on colour alone. */
  statusLabel: string;
  /** Coverage line e.g. "18 of 22 items priced". */
  coverageLabel: string;
  modeDeltas: readonly ModeDelta[];
  topDrivers: readonly TopCostDriver[];
  readComplete: boolean;
  priceSummary: PriceSummary | null;
};

const money = (value: number) => Math.round(value * 100) / 100;

export function formatDelta(delta: number | null, same: boolean, currency: string | null): string {
  if (same) return "same";
  if (delta === null) return "—";
  const abs = formatMoney(Math.abs(delta), currency);
  return delta < 0 ? `−${abs}` : `+${abs}`;
}

export function buildBudgetSummary(input: {
  period: (Pick<ShoppingPeriod, "currency" | "budgetAmount"> & { priceMode?: PriceMode }) | null;
  lines: readonly ShoppingLine[];
  windows?: readonly ShoppingPurchaseWindow[];
  quotes: readonly PriceBookQuote[];
  storeId?: string | null;
  asOf: string;
  readComplete: boolean;
}): BudgetSummary {
  const { period, lines, quotes, storeId, asOf, readComplete } = input;
  const windows = input.windows ?? [];
  const priceMode = normalizePriceMode(period?.priceMode);

  if (!period) {
    return {
      currency: null,
      priceMode,
      target: null,
      estimatedTotal: null,
      complete: false,
      pricedLines: 0,
      requiredLines: lines.length,
      unpricedLines: lines.length,
      headroom: null,
      overBy: null,
      pct: 0,
      barState: "under",
      statusLabel: "Save a list to see its budget",
      coverageLabel: "0 of 0 items priced",
      modeDeltas: PRICE_MODE_OPTIONS.map((opt) => ({
        mode: opt.value,
        label: opt.label,
        total: null,
        pricedLines: 0,
        delta: null,
        same: opt.value === priceMode,
      })),
      topDrivers: [],
      readComplete,
      priceSummary: null,
    };
  }

  const currency = period.currency;
  const target = period.budgetAmount;
  const summary = priceList({
    period,
    lines,
    windows,
    quotes,
    storeId,
    priceMode,
    asOf,
    readComplete,
  });

  const hasPriced = currency !== null && summary.pricedLines > 0;
  const estimatedTotal = hasPriced ? summary.knownSubtotal : null;
  const complete = summary.estimatedCheckoutAmount !== null;

  let headroom: number | null = null;
  let overBy: number | null = null;
  let pct = 0;
  let barState: BudgetBarState = "under";
  let statusLabel: string;

  if (estimatedTotal === null) {
    statusLabel = target === null ? "Set a weekly budget" : "Add prices to see your total";
  } else if (target === null) {
    statusLabel = "Set a weekly budget";
  } else if (target <= 0) {
    overBy = estimatedTotal > 0 ? estimatedTotal : null;
    headroom = money(target - estimatedTotal);
    pct = estimatedTotal > 0 ? 100 : 0;
    barState = estimatedTotal > 0 ? "over" : "under";
    statusLabel = estimatedTotal > 0 ? `Over by ${formatMoney(estimatedTotal, currency)}` : "On target";
  } else {
    headroom = money(target - estimatedTotal);
    const ratio = estimatedTotal / target;
    pct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
    if (estimatedTotal > target) {
      overBy = money(estimatedTotal - target);
      barState = "over";
      statusLabel = `Over by ${formatMoney(overBy, currency)}`;
    } else if (ratio >= 0.9) {
      barState = "near";
      statusLabel = `Near budget · ${formatMoney(headroom, currency)} left`;
    } else {
      barState = "under";
      statusLabel = `${formatMoney(headroom, currency)} left`;
    }
  }

  const modeDeltas: ModeDelta[] = PRICE_MODE_OPTIONS.map((opt) => {
    if (opt.value === priceMode) {
      return {
        mode: opt.value,
        label: opt.label,
        total: estimatedTotal,
        pricedLines: summary.pricedLines,
        delta: 0,
        same: true,
      };
    }
    const alt = priceList({
      period,
      lines,
      windows,
      quotes,
      storeId,
      priceMode: opt.value,
      asOf,
      readComplete,
    });
    const altTotal = currency !== null && alt.pricedLines > 0 ? alt.knownSubtotal : null;
    if (altTotal === null || estimatedTotal === null) {
      return {
        mode: opt.value,
        label: opt.label,
        total: altTotal,
        pricedLines: alt.pricedLines,
        delta: null,
        same: altTotal === estimatedTotal,
      };
    }
    const diff = money(altTotal - estimatedTotal);
    const same = Math.abs(diff) < 0.005;
    return {
      mode: opt.value,
      label: opt.label,
      total: altTotal,
      pricedLines: alt.pricedLines,
      delta: same ? 0 : diff,
      same,
    };
  });

  const lineNames = new Map(lines.map((line) => [line.id, line.name]));
  const totalForShare = estimatedTotal && estimatedTotal > 0 ? estimatedTotal : 1;
  const topDrivers: TopCostDriver[] = Object.entries(summary.lineCost)
    .filter(([, entry]) => entry.knownAmount > 0)
    .map(([lineId, entry]) => ({
      lineId,
      name: lineNames.get(lineId) ?? "Item",
      amount: entry.knownAmount,
      sharePct: Math.round((entry.knownAmount / totalForShare) * 100),
    }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name))
    .slice(0, 3);

  const itemWord = summary.requiredLines === 1 ? "item" : "items";
  const coverageLabel = `${summary.pricedLines} of ${summary.requiredLines} ${itemWord} priced`;

  return {
    currency,
    priceMode,
    target,
    estimatedTotal,
    complete,
    pricedLines: summary.pricedLines,
    requiredLines: summary.requiredLines,
    unpricedLines: summary.unpricedLines,
    headroom,
    overBy,
    pct,
    barState,
    statusLabel,
    coverageLabel,
    modeDeltas,
    topDrivers,
    readComplete,
    priceSummary: summary,
  };
}

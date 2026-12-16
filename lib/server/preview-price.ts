import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountDay } from "@/lib/server/account-day";
import { listQuotes, priceBookEnabled } from "@/lib/server/price-book";
import { priceList, type PriceSummary } from "@/lib/shopping/pricing";
import type { ShoppingPreviewResult } from "@/lib/shopping/preview-contract";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";

/**
 * The shopping preview's store-neutral price summary (Phase 20 1a, ticket 05, spec D6, D10, D12).
 *
 * With `PRICE_BOOK_ENABLED` off nothing here runs and the wire answer is the one it always was.
 * With it on, the summary from the price book replaces the planner's two budget notes and its
 * per-line price reasons: the planner still writes them (it may not change), and the wire drops them.
 * If the price book cannot be read, the answer degrades to today's: the planner's notes stay and no
 * summary is sent, so a failed price read never fails a preview.
 */
export const PLANNER_COVERAGE_NOTE = "Price coverage is incomplete; the budget cannot be confirmed.";
export const PLANNER_OVER_BUDGET_NOTE = "Estimated checkout cost exceeds the selected budget.";
const PLANNER_BUDGET_NOTES = new Set([PLANNER_COVERAGE_NOTE, PLANNER_OVER_BUDGET_NOTE]);

/**
 * The saved list's purchase windows, as accept will store them from the preview's replenishment:
 * `recipe_accept_preview` writes `buy_grams` 0 when the window's need is all in stock, else null
 * (the shopper's package rounding is not stored), and one row per plan line per window.
 */
export function previewWindows(periodId: string, lines: readonly ShoppingLine[],
  replenishment: ShoppingPreviewResult["replenishment"]): ShoppingPurchaseWindow[] {
  const planIds = new Set(lines.filter((line) => line.origin === "plan").map((line) => line.id));
  return replenishment.flatMap((window) => window.lines
    .filter((row) => planIds.has(row.lineId))
    .map((row) => ({ id: `${row.lineId}:${window.window.startDate}`, periodId, lineId: row.lineId,
      windowStartDate: window.window.startDate, windowEndDate: window.window.endDate,
      needGrams: row.needGrams, confirmedStockGrams: row.confirmedStockGrams,
      buyGrams: row.needGrams !== null && row.needGrams === row.confirmedStockGrams ? 0 : null,
      checked: row.checked, note: row.note, revision: row.revision })));
}

/** The summary for a list read from the database (accept) or built from a preview. */
export async function summarizePrice(client: SupabaseClient, userId: string, input: {
  period: Pick<ShoppingPeriod, "currency" | "budgetAmount" | "timezone" | "priceMode">;
  lines: readonly ShoppingLine[]; windows: readonly ShoppingPurchaseWindow[];
  readComplete: boolean; purpose: string;
}): Promise<PriceSummary> {
  const [quotes, day] = await Promise.all([listQuotes(client, userId),
    accountDay(client, userId, { purpose: input.purpose, requestZone: input.period.timezone })]);
  return priceList({ period: input.period, lines: input.lines, windows: input.windows,
    quotes, asOf: day.date, readComplete: input.readComplete });
}

export async function withPreviewPrice(client: SupabaseClient, userId: string,
  wire: ShoppingPreviewResult, readComplete: boolean): Promise<ShoppingPreviewResult> {
  if (!priceBookEnabled()) return wire;
  let priceSummary: PriceSummary;
  try {
    priceSummary = await summarizePrice(client, userId, { period: wire.period, lines: wire.lines,
      windows: previewWindows(wire.period.id, wire.lines, wire.replenishment), readComplete,
      purpose: "POST /api/shopping/preview" });
  } catch (error) {
    console.warn("shopping preview: price summary unavailable",
      error instanceof Error ? error.message : "unknown");
    return wire;
  }
  const reasons = new Set(wire.price.unknownReasons);
  const kept = (text: string) => !PLANNER_BUDGET_NOTES.has(text);
  return { ...wire,
    informationalIssues: wire.informationalIssues.filter((text) => kept(text) && !reasons.has(text)),
    compromise: wire.compromise.filter(kept),
    price: { ...wire.price, unknownReasons: [] },
    priceSummary };
}

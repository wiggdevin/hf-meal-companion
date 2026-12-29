import "server-only";
/** Store-neutral price summary overlay for shopping preview; degrades to legacy notes when off or unreadable. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountDay } from "@/lib/server/account-day";
import { errMsg } from "@/lib/server/plan-shopping-shared";
import { listQuotes, priceBookEnabled } from "@/lib/server/price-book";
import { priceList, type PriceSummary } from "@/lib/shopping/pricing";
import type { ShoppingPreviewResult } from "@/lib/shopping/preview-contract";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { boughtByWeek } from "@/lib/shopping/week/rows";

export const PLANNER_COVERAGE_NOTE = "Price coverage is incomplete; the budget cannot be confirmed.";
export const PLANNER_OVER_BUDGET_NOTE = "Estimated checkout cost exceeds the selected budget.";
const PLANNER_BUDGET_NOTES = new Set([PLANNER_COVERAGE_NOTE, PLANNER_OVER_BUDGET_NOTE]);

/** Purchase windows matching `recipe_accept_preview`: `buyGrams` is 0 when fully in stock, else null. */
export function previewWindows(periodId: string, lines: readonly ShoppingLine[],
  replenishment: ShoppingPreviewResult["replenishment"]): ShoppingPurchaseWindow[] {
  const planIds = new Set(lines.filter((line) => line.origin === "plan").map((line) => line.id));
  return replenishment.flatMap((window) => window.lines.filter((row) => planIds.has(row.lineId)).map((row) => ({
    id: `${row.lineId}:${window.window.startDate}`, periodId, lineId: row.lineId,
    windowStartDate: window.window.startDate, windowEndDate: window.window.endDate,
    needGrams: row.needGrams, confirmedStockGrams: row.confirmedStockGrams,
    buyGrams: row.needGrams !== null && row.needGrams === row.confirmedStockGrams ? 0 : null,
    checked: row.checked, note: row.note, revision: row.revision,
  })));
}
export async function summarizePrice(client: SupabaseClient, userId: string, input: {
  period: Pick<ShoppingPeriod, "currency" | "budgetAmount" | "timezone" | "priceMode" | "startDate" | "endDate">;
  lines: readonly ShoppingLine[]; windows: readonly ShoppingPurchaseWindow[]; readComplete: boolean; purpose: string;
}): Promise<PriceSummary> {
  const [quotes, day] = await Promise.all([
    listQuotes(client, userId), accountDay(client, userId, { purpose: input.purpose, requestZone: input.period.timezone }),
  ]);
  // Under four weeks is one shop: pricing it week by week would round up to a pack in every week.
  const windows = boughtByWeek(input.period) ? input.windows : [];
  return priceList({ period: input.period, lines: input.lines, windows, quotes, asOf: day.date, readComplete: input.readComplete });
}
export async function withPreviewPrice(client: SupabaseClient, userId: string,
  wire: ShoppingPreviewResult, readComplete: boolean): Promise<ShoppingPreviewResult> {
  if (!priceBookEnabled()) return wire;
  let priceSummary: PriceSummary;
  try {
    priceSummary = await summarizePrice(client, userId, {
      period: wire.period, lines: wire.lines, readComplete, purpose: "POST /api/shopping/preview",
      windows: previewWindows(wire.period.id, wire.lines, wire.replenishment),
    });
  } catch (error) { console.warn("shopping preview: price summary unavailable", errMsg(error)); return wire; }
  const reasons = new Set(wire.price.unknownReasons);
  const kept = (text: string) => !PLANNER_BUDGET_NOTES.has(text);
  return {
    ...wire, informationalIssues: wire.informationalIssues.filter((t) => kept(t) && !reasons.has(t)),
    compromise: wire.compromise.filter(kept), price: { ...wire.price, unknownReasons: [] }, priceSummary,
  };
}

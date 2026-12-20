import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { compareLists } from "@/lib/shopping/current";
import { shoppingDate } from "@/lib/shopping/labels";
import { DAY_MS } from "@/lib/shopping/shared";
import type { ShoppingPeriod } from "@/lib/shopping/types";

const MONTH = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", timeZone: "UTC" });
const valid = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(new Date(`${d}T12:00:00Z`).getTime());
export const MAX_LIST_SPAN_DAYS = 366;
export type NewListSpan = "this_week" | "next_week" | "custom";

export function compactRange(start: string, end: string): string {
  if (!valid(start) || !valid(end)) return `${start} – ${end}`;
  if (start === end) return shoppingDate(start);
  const a = new Date(`${start}T12:00:00Z`); const b = new Date(`${end}T12:00:00Z`);
  return a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth()
    ? `${DAY.format(a)}–${DAY.format(b)} ${MONTH.format(b)}` : `${shoppingDate(start)} – ${shoppingDate(end)}`;
}
export const listName = (p: Pick<ShoppingPeriod, "title" | "startDate" | "endDate">) =>
  p.title?.trim() || `List for ${compactRange(p.startDate, p.endDate)}`;
export const cycleOrder = <T extends Pick<ShoppingPeriod, "startDate" | "endDate" | "updatedAt">>(periods: readonly T[]): T[] =>
  [...periods].sort(compareLists);
export function stepList<T extends Pick<ShoppingPeriod, "id" | "startDate" | "endDate" | "updatedAt">>(
  periods: readonly T[], currentId: string | null, step: 1 | -1,
): T | null {
  const order = cycleOrder(periods);
  if (!order.length) return null;
  const at = order.findIndex((r) => r.id === currentId);
  return at < 0 ? order[0] : order[at + step] ?? null;
}
export const newListDates = (span: NewListSpan, today: string, custom?: { startDate: string; endDate: string }) =>
  span === "next_week" ? { startDate: addDays(today, 7), endDate: addDays(today, 13) }
    : span === "custom" && custom ? custom : { startDate: today, endDate: addDays(today, 6) };
export const listSpanDays = (start: string, end: string): number | null =>
  valid(start) && valid(end) ? Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / DAY_MS) : null;
export function newListProblem(dates: { startDate: string; endDate: string }): string | null {
  const span = listSpanDays(dates.startDate, dates.endDate);
  if (span === null) return "Pick both dates.";
  if (span < 0) return "Through must be on or after From.";
  return span > MAX_LIST_SPAN_DAYS ? "A list can cover a year at most." : null;
}
export const progressLine = (itemCount: number, checkedCount: number) =>
  itemCount === 0 ? "No items yet" : `${itemCount} ${itemCount === 1 ? "item" : "items"} · ${checkedCount} in cart`;

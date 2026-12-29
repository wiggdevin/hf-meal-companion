import { addDays, localDate } from "@/lib/recipes-hub/put-in-meal";
import type { FocusRanking } from "@/lib/meals/plate";
import { DAY_MS } from "@/lib/shopping/shared";
import type { PantryItem, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";

export const LINE_BOX_EXTRA_DAYS = 3;
export const LINE_BOX_MAX_DAYS = 21;
export const PANTRY_BOX_DAYS = 14;
export const FOCUS_DEFAULT_DAYS = 7;
export const FOCUS_MAX_DAYS = 31;
export type FocusKey = { key: string; from: string; to: string };
export type FocusState = { until: string | null; keys: FocusKey[] };

export const isUsedLine = (l: Pick<ShoppingLine, "checked" | "origin">, windowChecked = false) => l.checked || windowChecked || l.origin === "manual";
export const lineBoxEnd = (p: Pick<ShoppingPeriod, "startDate" | "endDate">) => {
  const ext = addDays(p.endDate, LINE_BOX_EXTRA_DAYS); const cap = addDays(p.startDate, LINE_BOX_MAX_DAYS);
  return ext < cap ? ext : cap;
};
export const lineActiveOn = (l: Pick<ShoppingLine, "checked" | "origin">, p: Pick<ShoppingPeriod, "startDate" | "endDate">, date: string, windowChecked = false) =>
  isUsedLine(l, windowChecked) && date >= p.startDate && date <= lineBoxEnd(p);
export const pantryAmountCounts = (g: number | string | null | undefined) => g == null || g === "" || Number(g) !== 0;
export const focusNameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

const dateFormats = new Map<string, Intl.DateTimeFormat>();
export function dateIn(instant: string, zone?: string | null): string {
  const at = new Date(instant);
  if (!Number.isFinite(at.getTime())) return instant.slice(0, 10);
  if (!zone) return localDate(at);
  try {
    let fmt = dateFormats.get(zone);
    if (!fmt) { fmt = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }); dateFormats.set(zone, fmt); }
    return fmt.format(at);
  } catch { return localDate(at); }
}
export const pantryActiveOn = (item: Pick<PantryItem, "confirmedAt">, date: string, zone?: string | null) => {
  const c = dateIn(item.confirmedAt, zone);
  return date >= c && date <= addDays(c, PANTRY_BOX_DAYS);
};
function zoneOffsetMs(ms: number, zone: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}
export function endOfLocalDay(date: string, zone?: string | null): string {
  const mid = Date.parse(`${addDays(date, 1)}T00:00:00Z`);
  let at = mid;
  if (zone) try { at = mid - zoneOffsetMs(mid, zone); at = mid - zoneOffsetMs(at, zone); } catch { at = mid; }
  return new Date(at - 1).toISOString();
}
export const shoppingFocusActive = (until: string | null | undefined, now: Date) =>
  typeof until === "string" && Number.isFinite(Date.parse(until)) && Date.parse(until) > now.getTime();
/** The open list's last day, or today once that day is over, so a focus never ends before it starts. */
export function defaultFocusEnd(now: Date, openPeriodEndDate: string | null, zone?: string | null): string {
  if (!openPeriodEndDate) return new Date(now.getTime() + FOCUS_DEFAULT_DAYS * DAY_MS).toISOString();
  const end = endOfLocalDay(openPeriodEndDate, zone ?? "UTC");
  return shoppingFocusActive(end, now) ? end : endOfLocalDay(dateIn(now.toISOString(), zone ?? "UTC"), zone ?? "UTC");
}
export const maxFocusEnd = (now: Date) => new Date(now.getTime() + FOCUS_MAX_DAYS * DAY_MS).toISOString();
export const coverageOf = (items: readonly { key: string; kcal: number }[], usedKeys: ReadonlySet<string>) => {
  const total = items.reduce((s, i) => s + Math.max(0, i.kcal), 0);
  if (!(total > 0)) return 0;
  return Math.round((items.filter((i) => usedKeys.has(i.key)).reduce((s, i) => s + Math.max(0, i.kcal), 0) / total) * 4) / 4;
};
export function focusKeysFrom(input: {
  periods: readonly Pick<ShoppingPeriod, "id" | "startDate" | "endDate">[];
  lines: readonly Pick<ShoppingLine, "id" | "periodId" | "name" | "checked" | "origin">[];
  checkedWindowLineIds: ReadonlySet<string>;
  pantry: readonly (Pick<PantryItem, "name" | "confirmedAt"> & { confirmedGrams?: number | string | null })[]; zone?: string | null;
}): FocusKey[] {
  const byId = new Map(input.periods.map((p) => [p.id, p]));
  const keys: FocusKey[] = [];
  for (const l of input.lines) {
    const p = byId.get(l.periodId); const key = p && isUsedLine(l, input.checkedWindowLineIds.has(l.id)) ? focusNameKey(l.name) : "";
    if (p && key) keys.push({ key, from: p.startDate, to: lineBoxEnd(p) });
  }
  for (const i of input.pantry) {
    const key = pantryAmountCounts(i.confirmedGrams) ? focusNameKey(i.name) : "";
    const from = dateIn(i.confirmedAt, input.zone);
    if (key) keys.push({ key, from, to: addDays(from, PANTRY_BOX_DAYS) });
  }
  const cmp = (x: string, y: string) => x < y ? -1 : x > y ? 1 : 0;
  return keys.sort((a, b) => cmp(a.key, b.key) || cmp(a.from, b.from) || cmp(a.to, b.to));
}
export const focusKeysOn = (keys: readonly FocusKey[], date: string) =>
  new Set(keys.filter((r) => date >= r.from && date <= r.to).map((r) => r.key));
export function focusRankingOn(state: FocusState | null | undefined, date: string, now: Date, zone?: string | null): (FocusRanking & { id: string }) | undefined {
  if (!state || !shoppingFocusActive(state.until, now) || date > dateIn(state.until as string, zone)) return undefined;
  const used = focusKeysOn(state.keys, date);
  return { id: `${state.until}|${[...used].sort().join(",")}`, coverageOf: (items) => coverageOf(items, used) };
}

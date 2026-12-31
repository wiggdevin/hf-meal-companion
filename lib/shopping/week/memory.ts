/** Keeps on this phone what the planned meals asked for when a list was made, or last put right. Of the last few lists. */
import { accountKey, type AccountHandle } from "@/lib/device/account";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { Store } from "@/lib/types";
import type { WeekMemory } from "@/lib/shopping/week/follow";

const KEY = "shop-week-meals", LISTS_MAX = 3;
/** `stamp`: what the meals stood on when the list was last found to be right. */
export type KeptWeek = WeekMemory & { periodId: string; stamp: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isKept = (v: unknown): v is KeptWeek => isObject(v) && typeof v.periodId === "string" && typeof v.people === "number" && typeof v.until === "string"
  && typeof v.stamp === "string" && isObject(v.meals) && Object.values(v.meals).every(isObject);
function allKept(account: AccountHandle): KeptWeek[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(accountKey(account, KEY)) ?? "[]");
    return Array.isArray(kept) ? kept.filter(isKept) : [];
  } catch { return []; }
}
export const keptWeek = (account: AccountHandle, periodId: string): KeptWeek | null => allKept(account).find((k) => k.periodId === periodId) ?? null;
export function keepWeek(account: AccountHandle, week: KeptWeek): void {
  const kept = [week, ...allKept(account).filter((k) => k.periodId !== week.periodId)].slice(0, LISTS_MAX);
  try { localStorage.setItem(accountKey(account, KEY), JSON.stringify(kept)); } catch { /* Optional: without it the rows say what the meals were. */ }
}
const hash = (said: string) => {
  let sum = 5381;
  for (let i = 0; i < said.length; i++) sum = (Math.imul(sum, 33) ^ said.charCodeAt(i)) >>> 0;
  return `${said.length}:${sum.toString(36)}`;
};
/** What the phone itself knows about the meals, in one word. */
export const phoneStamp = ({ days, foods, settings }: Store, today: string): string =>
  hash(JSON.stringify([today, Object.values(days).filter((d) => d.date >= today).map((d) => [d.date, d.itemOverrides, d.swaps, d.floorDay, d.dayTypeOverride]),
    Object.values(foods).map((f) => [f.id, f.status, f.updatedAt]), { ...settings, updatedAt: null, changedAt: null }]));
/** What the meals stand on. The same word means that there is no reason to plan the week again. */
export const mealStamp = (store: Store, today: string, recipes: readonly AcceptedRecipeSelection[]): string =>
  `${phoneStamp(store, today)}:${hash(JSON.stringify(recipes.map((r) => [r.id, r.localDate, r.slotId, r.recipeRevisionId, r.servingFraction, r.ruleMark?.verdict])))}`;

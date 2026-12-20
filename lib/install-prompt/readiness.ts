import type { Store } from "@/lib/types";
export const OPEN_COUNT_KEY = "meal-companion:install-prompt-opens";
const LAST_OPEN_AT_KEY = "meal-companion:install-prompt-last-open-at";
const OPEN_GAP_MS = 30 * 60 * 1000;
export const ANDROID_DECLINE_COOLDOWN_DAYS = 7;
const ANDROID_DECLINED_AT_KEY = "meal-companion:install-prompt-android-declined-at";
const ANDROID_DECLINED_MEAL_COUNT_KEY = "meal-companion:install-prompt-android-declined-meals";
type ReadWrite = Pick<Storage, "getItem" | "setItem">;
type Read = Pick<Storage, "getItem">;
const toCount = (raw: string | null) => {
  const n = raw === null ? 0 : Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
};
const toTimestamp = (raw: string | null) => {
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) ? n : null;
};
const isSameCalendarDay = (a: number, b: number) => {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
};
export function recordAppOpen(storage: ReadWrite, now: number = Date.now()): number {
  try {
    const current = toCount(storage.getItem(OPEN_COUNT_KEY));
    const last = toTimestamp(storage.getItem(LAST_OPEN_AT_KEY));
    if (last !== null && isSameCalendarDay(last, now) && now - last < OPEN_GAP_MS) return current;
    const next = current + 1;
    storage.setItem(OPEN_COUNT_KEY, String(next));
    storage.setItem(LAST_OPEN_AT_KEY, String(now));
    return next;
  } catch { return 0; }
}
export function readOpenCount(storage: Read): number {
  try { return toCount(storage.getItem(OPEN_COUNT_KEY)); } catch { return 0; }
}
let recordedThisLoad = false;
let hiddenAt: number | null = null;
export function recordPageOpenOnce(storage: ReadWrite, now: number = Date.now()): number | null {
  if (recordedThisLoad) return null;
  recordedThisLoad = true;
  return recordAppOpen(storage, now);
}
export function noteVisibilityHidden(now: number = Date.now()): void { hiddenAt = now; }
export function noteVisibilityVisible(storage: ReadWrite, now: number = Date.now()): number | null {
  const since = hiddenAt;
  hiddenAt = null;
  return since === null || now - since < OPEN_GAP_MS ? null : recordAppOpen(storage, now);
}
export function __resetPageOpenTrackingForTests(): void { recordedThisLoad = false; hiddenAt = null; }
export const hasLoggedAnyMeal = (store: Pick<Store, "days">): boolean =>
  Object.values(store.days ?? {}).some((day) => (day.extras?.length ?? 0) > 0 || Object.keys(day.eaten ?? {}).length > 0);
export const loggedMealCount = (store: Pick<Store, "days">): number =>
  Object.values(store.days ?? {}).reduce((total, day) => total + Object.keys(day.eaten ?? {}).length + (day.extras?.length ?? 0), 0);
export const meaningfulMomentReached = (hasLoggedMeal: boolean, opens: number): boolean => hasLoggedMeal || opens >= 2;
export function recordAndroidPromptDeclined(storage: ReadWrite, mealCount: number, now: number = Date.now()): void {
  try {
    storage.setItem(ANDROID_DECLINED_AT_KEY, String(now));
    storage.setItem(ANDROID_DECLINED_MEAL_COUNT_KEY, String(mealCount));
  } catch { /* ignore private-mode quota failures */ }
}
export function androidPromptOnCooldown(storage: Read, mealCount: number, now: number = Date.now()): boolean {
  try {
    const declinedAt = toTimestamp(storage.getItem(ANDROID_DECLINED_AT_KEY));
    if (declinedAt === null || mealCount > toCount(storage.getItem(ANDROID_DECLINED_MEAL_COUNT_KEY))) return false;
    return now - declinedAt < ANDROID_DECLINE_COOLDOWN_DAYS * 86_400_000;
  } catch { return false; }
}

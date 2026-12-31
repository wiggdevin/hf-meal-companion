// When two phones had different training plans, one is in use and the other one stays on this phone until the person picks.
import { currentAccountOrNull, isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { parseProgramDoc, PROGRAM_CHANGED, PROGRAM_DOC_KEY, subscribeActiveProgram } from "@/lib/training/active-program";
import { parseSchedule, SCHEDULE_CHANGED, SCHEDULE_KEY } from "@/lib/training/schedule";

const KEPT_KEY = "training-plan-other", KEPT_CHANGED = "jados:training-other", MAX_KEPT = 3;
/** The two items as this phone stores them. */
export type RawPlan = { program: string | null; week: string | null };
export type Plan = { program: object | null; week: object | null };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const isRawPlan = (v: unknown): v is RawPlan => isObj(v) && [v.program, v.week].every((x) => x === null || typeof x === "string");
export const planHere = (h: AccountHandle): RawPlan => ({ program: readAccountItem(h, PROGRAM_DOC_KEY), week: readAccountItem(h, SCHEDULE_KEY) });
/** Null: one of them can't be read here, for example because a newer version of the app wrote it. Then both copies stay as they are. */
export function planOf(raw: RawPlan): Plan | null {
  const program = parseProgramDoc(raw.program), week = parseSchedule(raw.week);
  if ((raw.program !== null && !program) || (raw.week !== null && !week)) return null;
  // A name that was cut in the middle of an emoji holds a half character, which the account can't store.
  return JSON.parse(JSON.stringify({ program, week: week && { start: week.start, count: week.count, name: week.name, ...(week.moves && { moves: week.moves }) } }),
    (_key, v: unknown) => (typeof v === "string" ? v.replace(/\0|\p{Cs}/gu, "") : v)) as Plan;
}
/** Postgres gives the keys back in another order. */
export const planText = (plan: Plan | null) => plan && JSON.stringify([plan.program, plan.week], (_key, v) => (isObj(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
export const samePlan = (a: RawPlan, b: RawPlan) => planText(planOf(a)) === planText(planOf(b));

const putItem = (h: AccountHandle, key: string, value: string | null): boolean => {
  if (value !== null) return writeAccountItem(h, key, value);
  removeAccountItem(h, key); return readAccountItem(h, key) === null;
};
/** Both items or neither: a week and a program that don't belong together would be worse than the older plan. */
export function putPlan(h: AccountHandle, next: RawPlan): boolean {
  const before = planHere(h);
  if (!planOf(next) || !putItem(h, SCHEDULE_KEY, next.week)) return false;
  if (!putItem(h, PROGRAM_DOC_KEY, next.program)) { putItem(h, SCHEDULE_KEY, before.week); return false; }
  for (const event of [SCHEDULE_CHANGED, PROGRAM_CHANGED]) window.dispatchEvent(new Event(event));
  return true;
}

/** Newest first, without the plan in use. */
export function keptPlans(h: AccountHandle): RawPlan[] {
  try {
    const list: unknown = JSON.parse(readAccountItem(h, KEPT_KEY) ?? "[]"), mine = planHere(h);
    return Array.isArray(list) ? list.filter(isRawPlan).filter((p) => planOf(p) && !samePlan(p, mine)) : [];
  } catch { return []; }
}
function saveKept(h: AccountHandle, plans: RawPlan[]): boolean {
  const saved = putItem(h, KEPT_KEY, plans.length ? JSON.stringify(plans) : null);
  window.dispatchEvent(new Event(KEPT_CHANGED)); return saved;
}
/** False: this phone is full or can't read the plan, so it must stay where it is. */
export const keepPlan = (h: AccountHandle, plan: RawPlan): boolean =>
  (!plan.program && !plan.week) || planOf(plan) !== null && saveKept(h, [plan, ...keptPlans(h).filter((p) => !samePlan(p, plan))].slice(0, MAX_KEPT));
export const dropPlan = (h: AccountHandle, plan: RawPlan): void => { saveKept(h, keptPlans(h).filter((p) => !samePlan(p, plan))); };
/** The plan that was in use is kept in its place, so the same tap takes it back. The other plans leave the list only once the new one is in use. */
export function switchPlan(h: AccountHandle, plan: RawPlan): boolean {
  if (!isCurrent(h) || isAccountClosing()) return false;
  const mine = planHere(h), before = [...(mine.program || mine.week ? [mine] : []), ...keptPlans(h)];
  if (!saveKept(h, before) || !putPlan(h, plan)) return false;
  saveKept(h, before.filter((p) => !samePlan(p, plan))); return true;
}
export const planName = (raw: RawPlan): string | null => (parseProgramDoc(raw.program)?.name ?? parseSchedule(raw.week)?.name ?? "").trim() || null;

export function subscribeKeptPlans(refresh: () => void): () => void {
  const stop = subscribeActiveProgram(refresh);
  for (const event of [KEPT_CHANGED, SCHEDULE_CHANGED]) window.addEventListener(event, refresh);
  return () => { stop(); for (const event of [KEPT_CHANGED, SCHEDULE_CHANGED]) window.removeEventListener(event, refresh); };
}
/** The newest kept plan and the one in use, as one text, so a page draws again when one of them changes. */
export const keptPlansNow = (): string | null => {
  const h = currentAccountOrNull();
  if (!h || isAccountClosing() || !planOf(planHere(h))) return null;
  const [kept] = keptPlans(h);
  return kept ? JSON.stringify([kept, planHere(h)]) : null;
};

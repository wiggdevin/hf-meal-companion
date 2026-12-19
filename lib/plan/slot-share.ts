/** Splits one day's target across open meal slots after fixed overrides, eaten slots, and logs. Pure. */
import { SLOT_TARGETS } from "@/lib/meals";
import { slotListFor } from "@/lib/plan";
import { consumedSnapshot, eatenPlanSnapshotIfUnlogged, slotHasOwnLog, undescribedEatenSlots } from "@/lib/plan/eaten-estimate";
import { entryMacros } from "@/lib/plan/entry-macros";
import { sumComponents } from "@/lib/plan/slot-override";
import { SLOT_ORDER } from "@/lib/plan-legacy";
import { resolveTargets, targetDayType } from "@/lib/targets";
import type { DayType, FoodComponent, Macros, SlotId, Store, StoredDay } from "@/lib/types";

export type Ratios = { carbRatio: number; fatRatio: number; proteinRatio: number };
const MEAL_IDS: SlotId[] = ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"];
const sameMacro = (a: number, b: number) => Math.abs(a - b) <= 1e-6;
const sameFoodComponents = (a: FoodComponent[], b: FoodComponent[]) =>
  a.length === b.length && a.every((x, i) => {
    const y = b[i];
    return x.name === y.name && x.qty === y.qty && x.unit === y.unit && x.role === y.role
      && sameMacro(x.macros.kcal, y.macros.kcal) && sameMacro(x.macros.protein, y.macros.protein)
      && sameMacro(x.macros.carbs, y.macros.carbs) && sameMacro(x.macros.fat, y.macros.fat);
  });

export const zeroMacros = (): Macros => ({ kcal: 0, protein: 0, carbs: 0, fat: 0 });
export const sumMacros = sumComponents;
const addMacros = (a: Macros, b: Macros): Macros => ({ kcal: a.kcal + b.kcal, protein: a.protein + b.protein, carbs: a.carbs + b.carbs, fat: a.fat + b.fat });
const divideMacros = (p: Macros, n: number): Macros => ({ kcal: p.kcal / n, protein: p.protein / n, carbs: p.carbs / n, fat: p.fat / n });

export function ratiosFor(store: Store, date: string): { dayType: DayType; targets: Macros | null; ratios: Ratios } {
  const dayType = targetDayType(date, store.days[date]?.dayTypeOverride, store.settings);
  const targets = resolveTargets(dayType, store.settings, date)?.macros ?? null;
  const baseline = SLOT_ORDER[dayType].reduce((t, s) => (SLOT_TARGETS[dayType][s] ? addMacros(t, SLOT_TARGETS[dayType][s]!) : t), zeroMacros());
  return {
    dayType, targets,
    ratios: {
      carbRatio: targets && baseline.carbs > 0 ? targets.carbs / baseline.carbs : 1,
      fatRatio: targets && baseline.fat > 0 ? targets.fat / baseline.fat : 1,
      proteinRatio: targets && baseline.protein > 0 ? targets.protein / baseline.protein : 1,
    },
  };
}

export function plannedSlotIds(store: Store, date: string, dayType: DayType): SlotId[] {
  const ids = slotListFor(dayType, store.settings, date);
  const day = store.days[date];
  const extras = MEAL_IDS.filter((id) => {
    const o = day?.itemOverrides?.[id];
    return !ids.includes(id) && (o?.added || o?.title || (o?.components.length ?? 0) > 0 || day?.eaten?.[id] || day?.swaps?.[id]);
  });
  return [...ids, ...extras].filter((id) => !day?.itemOverrides?.[id]?.removed || !!day?.eaten?.[id]);
}

export const loggedOutsideSlots = (day: StoredDay | undefined): Macros =>
  (day?.extras ?? []).reduce((acc, entry) => addMacros(acc, entryMacros(entry)), zeroMacros());

function fixedMacros(stored: StoredDay | undefined, id: SlotId, frozen: Macros): Macros | null {
  const o = stored?.itemOverrides?.[id];
  const consumed = consumedSnapshot(stored, id);
  if (consumed && (!o || (o.baseMealId === consumed.baseMealId && sameFoodComponents(o.components, consumed.components)))) return sumMacros(consumed.components);
  if (o && o.components.length > 0 && !o.followPlan && (!consumed || o.baseMealId === consumed.baseMealId)) return sumMacros(o.components);
  if (consumed) return sumMacros(consumed.components);
  if (o && !o.followPlan && (!o.added || o.cleared || o.components.length > 0)) return sumMacros(o.components);
  if (!stored?.eaten?.[id]) return null;
  const snapshot = eatenPlanSnapshotIfUnlogged(stored, id);
  return snapshot ? sumMacros(snapshot) : !undescribedEatenSlots(stored, [id]).has(id) || slotHasOwnLog(stored, id) ? zeroMacros() : { ...frozen };
}

export function frozenEatenShare(store: Store, date: string, dayType: DayType, slot: SlotId): Macros | undefined {
  const stored = store.days[date];
  if (!slot.startsWith("meal-") || !undescribedEatenSlots(stored, [slot]).has(slot) || slotHasOwnLog(stored, slot)) return undefined;
  const { targets } = ratiosFor(store, date);
  const slots = plannedSlotIds(store, date, dayType);
  return targets && slots.includes(slot) ? divideMacros(remainingPool(targets, zeroMacros()), slots.length) : undefined;
}

function slotTarget(store: Store, date: string, dayType: DayType, slot: SlotId, planning: boolean): Macros | undefined {
  if (!slot.startsWith("meal-")) return undefined;
  const { targets } = ratiosFor(store, date);
  const slots = plannedSlotIds(store, date, dayType);
  if (!targets || !slots.includes(slot)) return undefined;
  const stored = store.days[date];
  const frozen = divideMacros(remainingPool(targets, zeroMacros()), slots.length);
  const fixed = slots.flatMap((id) => {
    if (planning && id === slot && !stored?.eaten?.[id]) return [];
    const macros = fixedMacros(stored, id, frozen);
    return macros ? [{ id, macros }] : [];
  });
  const count = slots.length - fixed.length;
  if (fixed.some((i) => i.id === slot) || count <= 0) return undefined;
  return divideMacros(remainingPool(targets, fixed.reduce((acc, item) => addMacros(acc, item.macros), loggedOutsideSlots(stored))), count);
}

export const scaledSlotTarget = (store: Store, date: string, dayType: DayType, slot: SlotId) => slotTarget(store, date, dayType, slot, false);
export const planningSlotTarget = (store: Store, date: string, dayType: DayType, slot: SlotId) =>
  store.days[date]?.eaten?.[slot] ? undefined : slotTarget(store, date, dayType, slot, true);

// Fit macros inside remaining kcal (protein > fat > carbs) so kcal >= 4P + 4C + 9F always holds.
export function remainingPool(targets: Macros, used: Macros): Macros {
  const left = (k: keyof Macros) => Math.max(0, targets[k] - used[k]);
  const kcal = left("kcal");
  const protein = Math.min(left("protein"), kcal / 4);
  const afterProtein = Math.max(0, kcal - 4 * protein);
  const fat = Math.min(left("fat"), afterProtein / 9);
  return { kcal, protein, carbs: Math.min(left("carbs"), Math.max(0, afterProtein - 9 * fat) / 4), fat };
}

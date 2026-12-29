/** Pure Store + date → ResolvedDay resolver shared by the UI and MCP server. */
import { getMealOptions, SLOT_LABELS } from "./meals";
import { consumedSnapshot, eatenEstimateMeal, eatenPlanSnapshot, eatenPlanSnapshotIfUnlogged, slotHasOwnLog,
  undescribedEatenSlots } from "@/lib/plan/eaten-estimate";
import { planMealsForDay } from "./foods/layout-plan";
import { SUGGESTIONS_NEED_CONNECTION } from "./meals/snapshot";
import { generationPool, poolAnchors } from "./meals/pool";
import type { Food } from "./foods";
import type { Shortage } from "./meals/plate";
import type { NutrientCode } from "./nutrients/codes";
import type { Snapshot } from "./nutrients/snapshot";
import { totalsFor, type NutrientTotal } from "./nutrients/totals";
import { resolveSlotTimes, shiftTime } from "./plan";
import { BASE_SLOT_TIMES } from "./plan-legacy";
import { rotationIndex } from "./rotation";
import type { DayType, FoodComponent, Macros, Meal, ResolvedDay, ResolvedSlot, RuleMark, SlotId, SlotOverride,
  Store } from "./types";
import { componentsForSlot } from "./plan/slot-override";
import { componentRuleMark, currentEligibleView, focusOf, knownBlocks, mealEvidenceOf, openWorldOf, recipeRuleMark, worstRuleMark,
  type EligibleView } from "./foods/rule-marks";
import { livePool, type OpenWorldInputs } from "./meals/open-world";
import { entryMacros } from "./plan/entry-macros";
import { frozenEatenShare, plannedSlotIds, ratiosFor, scaledSlotTarget, sumMacros, zeroMacros } from "./plan/slot-share";
export { entryMacros, measuredItems, snapshotMacros } from "./plan/entry-macros";
export { frozenEatenShare, loggedOutsideSlots, planningSlotTarget, plannedSlotIds, ratiosFor, scaledSlotTarget,
  type Ratios } from "./plan/slot-share";
const HISTORICAL_RITUAL_IDS: SlotId[] = ["coffee", "pouches-pre", "post-refuel", "hot-chocolate"];
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function savedRitualIds(store: Store, date: string): SlotId[] {
  const day = store.days[date];
  return HISTORICAL_RITUAL_IDS.filter((id) => (!day?.itemOverrides?.[id]?.removed || !!day?.eaten?.[id])
    && (day?.eaten?.[id] || day?.itemOverrides?.[id] || day?.swaps?.[id] || day?.notes?.[id]));
}
function historicalOption(dayType: DayType, slot: SlotId, date: string, swapId?: string): Meal | null {
  const fallbackType: DayType = slot === "pouches-pre" ? "training-10" : slot === "post-refuel" ? "training-7-fasted" : "rest";
  const pool = getMealOptions(dayType, slot).length ? getMealOptions(dayType, slot) : getMealOptions(fallbackType, slot);
  return swapId ? pool.find((meal) => meal.id === swapId) ?? null : pool[rotationIndex(date, pool.length, slot)] ?? null;
}
function timesForLayout(ids: SlotId[], store: Store, date: string, dayType: DayType): Map<SlotId, string> {
  const scheduled = new Map(resolveSlotTimes(dayType, store.settings, date).map(({ slot, time }) => [slot, time]));
  const times = new Map<SlotId, string>();
  let previous = "";
  for (const id of ids) {
    const override = store.days[date]?.itemOverrides?.[id]?.time;
    const later = previous ? shiftTime(previous, 150) : "12:00";
    const time = override && CLOCK_TIME.test(override) ? override : scheduled.get(id) ?? (later > "21:30" ? "21:30" : later);
    times.set(id, time);
    previous = time;
  }
  return times;
}
export const dayNutrientTotals = (day: ResolvedDay): Map<NutrientCode, NutrientTotal> =>
  totalsFor(day.extras.flatMap((e) => e.items ?? []).map((item) => ({ snapshot: (item.snapshot ?? {}) as Snapshot })));
export const dayHasPartialNutrition = (day: ResolvedDay): boolean =>
  day.extras.some((entry) => entry.nutritionPartial === true);
function generationInputs(
  store: Store, date: string, dayType: DayType, targets: Macros | null,
  layoutIds: SlotId[], eligibleFoodIds?: ReadonlySet<string>,
) {
  const stored = store.days[date];
  const undescribedEaten = undescribedEatenSlots(stored, layoutIds);
  const view = currentEligibleView(store.foods, store.settings, eligibleFoodIds);
  const generated = targets && store.settings.ruleReviewReady === true && view
    ? layoutIds.flatMap((id) => {
      const target = scaledSlotTarget(store, date, dayType, id);
      return target ? [{ id, target }] : [];
    }) : [];
  const fixedProteins = new Set(layoutIds.filter((id) => !generated.some((entry) => entry.id === id))
    .flatMap((id) => stored?.itemOverrides?.[id]?.components ?? [])
    .filter((part) => part.role === "protein").map((part) => part.name.toLowerCase()));
  const open: OpenWorldInputs | undefined = view ? openWorldOf(eligibleFoodIds) : undefined;
  const source = open ? Object.entries(livePool(open, store.foods))
    : Object.entries(store.foods).filter(([id]) => view?.ids.has(id));
  const eligibleFoods = Object.fromEntries(source
    .filter(([, food]) => food.role !== "protein" || !fixedProteins.has(food.name.toLowerCase()))) as Record<string, Food>;
  return { generated, eligibleFoods, undescribedEaten, view, open };
}
/** What the day planner is asked for one day: the open meals with their targets, and everything it ranks by. */
function askForDay(
  store: Store, date: string, dayType: DayType, targets: Macros | null,
  layoutIds: SlotId[], layoutTimes: Map<SlotId, string>, eligibleFoodIds?: ReadonlySet<string>,
) {
  const pool = generationInputs(store, date, dayType, targets, layoutIds, eligibleFoodIds);
  return { ...pool, slots: pool.generated.map((slot) => ({ ...slot, clock: layoutTimes.get(slot.id) ?? null })),
    evidence: mealEvidenceOf(eligibleFoodIds), focus: focusOf(eligibleFoodIds, date), cuisines: store.settings.cuisines,
    quick: store.days[date]?.floorDay === true };
}
function planForDay(...input: Parameters<typeof askForDay>) {
  const ask = askForDay(...input);
  const plan = planMealsForDay(input[1], ask.slots, ask.eligibleFoods, undefined, ask.evidence, ask.open, ask.focus, ask.cuisines, ask.quick);
  return { ...ask, plan, required: ask.slots.length };
}
/** The same question that `resolveDay` puts to the day planner, for a planner that looks at more than one day. */
export function dayPlanAsk(store: Store, date: string, eligibleFoodIds?: ReadonlySet<string>) {
  const { dayType, targets } = ratiosFor(store, date), layoutIds = plannedSlotIds(store, date, dayType);
  return askForDay(store, date, dayType, targets, layoutIds, timesForLayout(layoutIds, store, date, dayType), eligibleFoodIds);
}
function generatedPlan(store: Store, date: string, eligibleFoodIds?: ReadonlySet<string>) {
  if (!eligibleFoodIds || store.settings.ruleReviewReady !== true) return null;
  const { dayType, targets } = ratiosFor(store, date);
  if (!targets) return null;
  const layoutIds = plannedSlotIds(store, date, dayType);
  const res = planForDay(store, date, dayType, targets, layoutIds, timesForLayout(layoutIds, store, date, dayType), eligibleFoodIds);
  return res.view ? { plan: res.plan, required: res.required, pool: res.eligibleFoods } : null;
}
export const generatedProteinAvailabilityForDay = (store: Store, date: string, eligibleFoodIds?: ReadonlySet<string>) =>
  generatedNotesForDay(store, date, eligibleFoodIds)?.proteins ?? null;
export const generatedShortagesForDay = (store: Store, date: string, eligibleFoodIds?: ReadonlySet<string>) =>
  generatedNotesForDay(store, date, eligibleFoodIds)?.shortages ?? null;
export function generatedNotesForDay(store: Store, date: string, eligibleFoodIds?: ReadonlySet<string>): {
  proteins: { available: number; required: number };
  shortages: Partial<Record<SlotId, Shortage>>;
  misses: Partial<Record<SlotId, string>>;
} | null {
  const run = generatedPlan(store, date, eligibleFoodIds);
  if (!run) return null;
  const available = poolAnchors(generationPool(run.pool)).length;
  const short = run.plan.shortages.some(({ shortage }) =>
    shortage.missing.includes("anchor") || shortage.reason === SUGGESTIONS_NEED_CONNECTION);
  return {
    proteins: { available, required: short ? run.required : Math.min(run.required, available) },
    shortages: Object.fromEntries(run.plan.shortages.map(({ slot, shortage }) => [slot, shortage])),
    misses: Object.fromEntries(run.plan.misses.map(({ slot, reason }) => [slot, reason])),
  };
}
function savedRuleMarks(
  store: Store, override: SlotOverride | undefined, generated: boolean,
  components: FoodComponent[], view: EligibleView | undefined, admitted?: readonly Food[],
): (RuleMark | null)[] {
  if (generated) return components.map(() => null);
  if (override?.baseMealId?.startsWith("recipe:")) {
    const mark = recipeRuleMark(override, store.foods, view);
    return components.map(() => mark);
  }
  return components.map((component) => componentRuleMark(component, store.foods, view, admitted));
}
export function resolveDay(
  store: Store, date: string, waterCups = 0, eligibleFoodIds?: ReadonlySet<string>,
): ResolvedDay {
  const stored = store.days[date];
  const { dayType, targets } = ratiosFor(store, date);
  const isFloorDay = stored?.floorDay ?? false;
  const layoutIds = plannedSlotIds(store, date, dayType);
  const layoutTimes = timesForLayout(layoutIds, store, date, dayType);
  const { plan, undescribedEaten, view, open } = planForDay(store, date, dayType, targets, layoutIds, layoutTimes, eligibleFoodIds);
  const rotationBySlot = new Map(plan.meals.map((entry) => [entry.slot, entry.meal]));
  const admittedFoods = open ? Object.values(livePool(open, store.foods)) : undefined;
  const markView = view ?? knownBlocks(eligibleFoodIds);
  const slots: ResolvedSlot[] = [...layoutIds, ...savedRitualIds(store, date)].map((slotId) => {
    const historical = HISTORICAL_RITUAL_IDS.includes(slotId);
    const historicalMeal = historical && (stored?.eaten?.[slotId] || stored?.swaps?.[slotId])
      ? historicalOption(dayType, slotId, date, stored?.swaps?.[slotId]) : null;
    const baseMeal = rotationBySlot.get(slotId) ?? historicalMeal;
    const override = stored?.itemOverrides?.[slotId];
    const consumed = consumedSnapshot(stored, slotId);
    const planSnapshot = eatenPlanSnapshot(stored, slotId);
    const components = consumed?.components ?? eatenPlanSnapshotIfUnlogged(stored, slotId)
      ?? (planSnapshot ? [] : componentsForSlot(baseMeal?.components ?? [], override));
    const meal = consumed
      ? { id: consumed.baseMealId, name: consumed.title, slot: slotId, prepMinutes: 0, tags: [], components, macros: sumMacros(components) } satisfies Meal
      : override?.cleared ? null
      : override && !(override.followPlan && !baseMeal && !components.length)
        ? {
          ...(baseMeal ?? { id: override.baseMealId ?? `plan:${slotId}`, name: SLOT_LABELS[slotId], slot: slotId, prepMinutes: 0, tags: [] }),
          name: override.title ?? baseMeal?.name ?? SLOT_LABELS[slotId],
          components, macros: sumMacros(components),
          reasons: override.followPlan ? baseMeal?.reasons : undefined,
        } satisfies Meal
      : baseMeal ?? null;
    const loggedRitual = historical && slotHasOwnLog(stored, slotId) && undescribedEatenSlots(stored, [slotId]).has(slotId);
    const loggedSnapshot = !consumed && !!planSnapshot && slotHasOwnLog(stored, slotId);
    const estimate = undescribedEaten.has(slotId)
      ? eatenEstimateMeal(date, slotId, frozenEatenShare(store, date, dayType, slotId), stored)
      : loggedRitual || loggedSnapshot ? eatenEstimateMeal(date, slotId, undefined, stored) : null;
    const shown = estimate ?? meal;
    const eatenAt = shown ? stored?.eaten?.[slotId] : undefined;
    const historicalBase = BASE_SLOT_TIMES[dayType][slotId] ?? BASE_SLOT_TIMES.rest[slotId]
      ?? BASE_SLOT_TIMES["training-10"][slotId] ?? BASE_SLOT_TIMES["training-7-fasted"][slotId] ?? "12:00";
    const time = layoutTimes.get(slotId) ?? (override?.time && CLOCK_TIME.test(override.time)
      ? override.time : shiftTime(store.settings.slotTimes[slotId] ?? historicalBase, store.settings.shiftMinutes));
    const shownComponents = estimate ? [] : components;
    const fromRotation = !consumed && !planSnapshot && rotationBySlot.has(slotId)
      && (!override || (!!override.followPlan && !override.baseMealId?.startsWith("recipe:")));
    const componentRuleMarks = eatenAt || !shown ? shownComponents.map(() => null)
      : savedRuleMarks(store, override, fromRotation, shownComponents, markView, admittedFoods);
    return {
      slot: slotId, time, label: SLOT_LABELS[slotId], meal: shown, components: shownComponents,
      macros: estimate ? estimate.macros : meal ? sumMacros(components) : zeroMacros(),
      eaten: !!eatenAt, eatenAt, note: stored?.notes?.[slotId],
      ruleMark: !eatenAt && shown && shownComponents.length === 0 && !fromRotation && override?.baseMealId?.startsWith("recipe:")
        ? recipeRuleMark(override, store.foods, markView) : worstRuleMark(componentRuleMarks),
      componentRuleMarks,
    };
  }).sort((a, b) => a.time.localeCompare(b.time));
  const extras = stored?.extras ?? [];
  const add = (acc: Macros, m: Macros): Macros => ({
    protein: acc.protein + m.protein, carbs: acc.carbs + m.carbs, fat: acc.fat + m.fat, kcal: acc.kcal + m.kcal,
  });
  const raw = extras.reduce((acc, e) => add(acc, entryMacros(e)), slots.filter((s) => s.eaten).reduce((acc, s) => add(acc, s.macros), zeroMacros()));
  const consumed: Macros = { protein: Math.round(raw.protein), carbs: Math.round(raw.carbs), fat: Math.round(raw.fat), kcal: Math.round(raw.kcal) };
  return { date, dayType, isFloorDay, targets, slots, extras, consumed, waterCups, gut: stored?.gut, weightLb: stored?.weightLb };
}

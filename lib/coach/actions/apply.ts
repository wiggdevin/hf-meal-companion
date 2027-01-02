"use client";

// Client apply/undo bindings for every registered action kind, kept separate from pure schemas.
import { applyLogWater, applyLogWeight, undoLogWater, undoLogWeight } from "@/lib/coach/apply-body";
import { applyDeleteEntry, applyMoveEntry, undoDeleteEntry, undoMoveEntry } from "@/lib/coach/apply-entries";
import { applyLogGut, undoLogGut } from "@/lib/coach/apply-gut";
import { applyLog, undoLog } from "@/lib/coach/apply-log";
import { applyFoodListMark, undoFoodListMark } from "@/lib/coach/apply-prefs";
import { applySetTargets, applyUpdateProfile, undoSettingsAction } from "@/lib/coach/apply-profile";
import { applyShiftSchedule, undoShiftSchedule } from "@/lib/coach/apply-schedule";
import { applyRestoreSlot, applySkipSlot, undoSkipSlot } from "@/lib/coach/apply-skip";
import { applyMove, applyPlanMeals, applySetSlotMeal, applySlot, undoMove, undoSlot } from "@/lib/coach/apply-slot";
import { applyChangeExercises, applyChangeRuns, applyMoveWorkout, undoChangeExercises, undoChangeRuns, undoMoveWorkout } from "@/lib/coach/apply-training";
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import type { RegisteredTypes } from "@/lib/coach/actions";
import type { ApplyBinding, SpecTypes } from "@/lib/coach/actions/spec";
import { COUNT_LOG_FAILURE } from "@/lib/today/count-log-once";
import type { SlotId } from "@/lib/types";

type Bindings = { [D in RegisteredTypes as D["kind"]]: ApplyBinding<D> };
type Online = typeof import("@/lib/coach/apply-online");

const foodList = { apply: applyFoodListMark, undo: undoFoodListMark };
const slotItem = { apply: applySlot, undo: undoSlot };

// Online-only handlers stay lazy so they do not bloat the initial bundle.
async function online<T>(run: (m: Online, account: AccountHandle) => Promise<T>, account = accountHandle()): Promise<T> {
  const ready = await import("@/lib/coach/apply-online").catch(() => null);
  assertCurrent(account);
  if (!ready) throw new Error("That part of Dash did not load. Connect and try again.");
  return run(ready, account);
}

const logged: ApplyBinding<Extract<RegisteredTypes, { kind: "log_meal" }>> = {
  apply: async (a, ctx) => {
    const done = await applyLog(a, ctx);
    if (!a.instead || done.status !== "applied") return done;
    return online((m, acc) => m.inPlaceOfPlan(a.date, a.slot as SlotId, done, acc), ctx.account)
      .catch(() => ({ ...done, notices: [COUNT_LOG_FAILURE] }));
  },
  undo: (t, ctx) => { const { instead } = t; return undoLog(t, instead && (() => online((m, acc) => m.backToPlan({ ...t, instead }, acc, ctx?.rules), ctx?.account))); },
};

type Marks = ApplyBinding<Extract<RegisteredTypes, { kind: "mark_eaten" | "mark_not_eaten" }>>;
const eaten: Marks = {
  apply: (a, ctx) => online((m, acc) => m.applyMarkEaten(a, acc, ctx), ctx.account),
  undo: (t) => online((m, acc) => m.undoMarkEaten(t, acc)),
};

const BINDINGS: Bindings = {
  log_meal: logged,
  add_slot_item: slotItem, remove_slot_item: slotItem, set_slot_item: slotItem,
  move_slot: { apply: applyMove, undo: undoMove },
  add_to_avoid: foodList, remove_from_avoid: foodList,
  add_to_eats: foodList, remove_from_eats: foodList,
  set_slot_meal: { apply: applySetSlotMeal, undo: undoSlot }, plan_meals: { apply: applyPlanMeals, undo: undoSlot },
  delete_entry: { apply: applyDeleteEntry, undo: undoDeleteEntry },
  move_entry: { apply: applyMoveEntry, undo: undoMoveEntry },
  save_recipe: {
    apply: (a, ctx) => online((m, acc) => m.applySaveRecipe(a, { ...ctx, account: acc }), ctx.account),
    undo: (t) => online((m, acc) => m.undoSaveRecipe(t, acc)),
  },
  shift_schedule: { apply: applyShiftSchedule, undo: undoShiftSchedule },
  log_water: { apply: applyLogWater, undo: undoLogWater },
  log_weight: { apply: applyLogWeight, undo: (t, ctx) => (ctx?.elsewhere ? online((m, acc) => m.undoWeightElsewhere(acc, t, ctx.now, ctx.actionId), ctx.account) : undoLogWeight(t, { card: ctx?.actionId })) },
  update_profile: { apply: applyUpdateProfile, undo: (t, ctx) => undoSettingsAction(t, ctx) },
  set_targets: { apply: applySetTargets, undo: (t, ctx) => undoSettingsAction(t, ctx) },
  add_to_shopping_list: {
    apply: (a, ctx) => online((m, acc) => m.applyAddToShoppingList(a, { ...ctx, account: acc }), ctx.account),
    undo: (t) => online((m, acc) => m.undoAddToShoppingList(t, acc)),
  },
  change_shopping_list: {
    apply: (a, ctx) => online((m, acc) => m.applyShoppingChange(a, { ...ctx, account: acc }), ctx.account),
    undo: (t) => online((m, acc) => m.undoShoppingChange(t, acc)),
  },
  build_shopping_list: {
    apply: (a, ctx) => online((m, acc) => m.applyBuildList(a, { ...ctx, account: acc }), ctx.account),
    undo: (t) => online((m, acc) => m.undoBuildList(t, acc)),
  },
  change_kitchen: {
    apply: (a, ctx) => online((m, acc) => m.applyKitchenChange(a, { ...ctx, account: acc }), ctx.account),
    undo: (t) => online((m, acc) => m.undoKitchenChange(t, acc)),
  },
  routine_change: {
    apply: (a,ctx)=>online((m,account)=>m.applyRoutine(a,{...ctx,account}),ctx.account),
    undo: (t,ctx)=>online((m,account)=>m.undoRoutine(t,{...ctx,account}),ctx?.account),
  },
  set_day_type: {
    apply: (a, ctx) => online((m, acc) => m.applyDayType(a, acc), ctx.account),
    undo: (t) => online((m, acc) => m.undoDayType(t, acc)),
  },
  skip_slot: { apply: applySkipSlot, undo: undoSkipSlot },
  restore_slot: { apply: applyRestoreSlot, undo: undoSkipSlot },
  set_shopping_focus: {
    apply: (a, ctx) => online((m, acc) => m.applySetShoppingFocus(a, { account: acc }), ctx.account),
    undo: (t) => online((m, acc) => m.undoSetShoppingFocus(t, acc)),
  },
  set_reminder: {
    apply: (a, ctx) => online((m, acc) => m.applySetReminder(a, { ...ctx, account: acc }), ctx.account),
    undo: (t) => online((m, acc) => m.undoSetReminder(t, acc)),
  },
  delete_reminder: {
    apply: (a, ctx) => online((m, acc) => m.applyDeleteReminder(a, { ...ctx, account: acc }), ctx.account),
    undo: (t) => online((m, acc) => m.undoDeleteReminder(t, acc)),
  },
  log_gut: { apply: applyLogGut, undo: undoLogGut },
  move_workout: { apply: applyMoveWorkout, undo: undoMoveWorkout },
  change_exercises: { apply: applyChangeExercises, undo: undoChangeExercises },
  change_runs: { apply: applyChangeRuns, undo: undoChangeRuns },
  log_workout: {
    apply: (a, ctx) => online((m, acc) => m.applyLogWorkout(a, { ...ctx, account: acc }), ctx.account),
    undo: (t) => online((m, acc) => m.undoLogWorkout(t, acc)),
  },
  correct_amount: {
    apply: (a, ctx) => online((m, acc) => m.applyCorrectAmount(a, acc), ctx.account),
    undo: (t) => online((m, acc) => m.undoCorrectAmount(t, acc)),
  },
  remove_logged_food: {
    apply: (a, ctx) => online((m, acc) => m.applyRemoveLoggedFood(a, acc), ctx.account),
    undo: (t) => online((m, acc) => m.undoRemoveLoggedFood(t, acc)),
  },
  mark_eaten: eaten, mark_not_eaten: eaten,
  note_meal: {
    apply: (a, ctx) => online((m, acc) => m.applyNote(a, acc), ctx.account),
    undo: (t) => online((m, acc) => m.undoNote(t, acc)),
  },
  set_meal_times: {
    apply: (a, ctx) => online((m, acc) => m.applyMealTimes(a, acc, ctx), ctx.account),
    undo: (t) => online((m, acc) => m.undoMealTimes(t, acc)),
  },
  set_meal_count: {
    apply: (a, ctx) => online((m, acc) => m.applyMealCount(a, acc, ctx), ctx.account),
    undo: (t) => online((m, acc) => m.undoMealCount(t, acc)),
  },
};

export const applyBindingFor = (kind: string): ApplyBinding<SpecTypes> | undefined =>
  Object.hasOwn(BINDINGS, kind) ? (BINDINGS as Record<string, ApplyBinding<SpecTypes>>)[kind] : undefined;

"use client";
/** Network-dependent coach writes bundled into one lazy chunk loaded on tap. */
import * as kitchen from "@/lib/coach/apply-kitchen";
import * as add from "@/lib/coach/apply-shopping";
import * as lines from "@/lib/coach/apply-shopping-lines";
import { shoppingChanged } from "@/lib/shopping/changed";

/** An open Shop page reads the list again after it, also when only a part was saved. */
const told = <A extends unknown[], R>(work: (...args: A) => Promise<R>) => (...args: A) => work(...args).finally(shoppingChanged);
export const applyAddToShoppingList = told(add.applyAddToShoppingList), undoAddToShoppingList = told(add.undoAddToShoppingList);
export const applyShoppingChange = told(lines.applyShoppingChange), undoShoppingChange = told(lines.undoShoppingChange);
/** This one tells the page itself, with the list that it is about. */
export { applyBuildList, undoBuildList } from "@/lib/coach/apply-build-list";
export const applyKitchenChange = told(kitchen.applyKitchenChange), undoKitchenChange = told(kitchen.undoKitchenChange);
export { applyDayType, undoDayType } from "@/lib/coach/apply-day-type";
export { applyCorrectAmount, undoCorrectAmount } from "@/lib/coach/apply-amount";
export { applyRemoveLoggedFood, undoRemoveLoggedFood } from "@/lib/coach/apply-take-out";
export { applyMarkEaten, undoMarkEaten } from "@/lib/coach/apply-eaten";
export { backToPlan, inPlaceOfPlan } from "@/lib/coach/apply-instead";
export { applyMealCount, undoMealCount } from "@/lib/coach/apply-meal-count";
export { applyMealTimes, undoMealTimes } from "@/lib/coach/apply-meal-times";
export { applyNote, undoNote } from "@/lib/coach/apply-note";
export { applyDeleteReminder, applySetReminder, undoDeleteReminder, undoSetReminder } from "@/lib/coach/apply-reminder";
export { applySaveRecipe, undoSaveRecipe } from "@/lib/coach/apply-recipe";
export { applyLogWorkout, undoLogWorkout } from "@/lib/coach/apply-workout";
export { applySetShoppingFocus, undoSetShoppingFocus } from "@/lib/coach/apply-shopping-focus";
export { undoWeightElsewhere } from "@/lib/coach/undo-weight-elsewhere";
export { applyRoutine, undoRoutine } from "./apply-routine";

"use client";
/** Network-dependent coach writes bundled into one lazy chunk loaded on tap. */
export { applyAddToShoppingList, undoAddToShoppingList } from "@/lib/coach/apply-shopping";
export { applyShoppingChange, undoShoppingChange } from "@/lib/coach/apply-shopping-lines";
export { applyCorrectAmount, undoCorrectAmount } from "@/lib/coach/apply-amount";
export { applyMarkEaten, undoMarkEaten } from "@/lib/coach/apply-eaten";
export { backToPlan, inPlaceOfPlan } from "@/lib/coach/apply-instead";
export { applyMealTimes, undoMealTimes } from "@/lib/coach/apply-meal-times";
export { applyDeleteReminder, applySetReminder, undoDeleteReminder, undoSetReminder } from "@/lib/coach/apply-reminder";
export { applySaveRecipe, undoSaveRecipe } from "@/lib/coach/apply-recipe";
export { applyLogWorkout, undoLogWorkout } from "@/lib/coach/apply-workout";
export { applySetShoppingFocus, undoSetShoppingFocus } from "@/lib/coach/apply-shopping-focus";

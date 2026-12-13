"use client";

/** The coach writes that always need the network, as the one chunk that lib/coach/actions/apply.ts
 *  loads at the tap: a chunk each would cost the home page's first load more than it saves. */
export { applyAddToShoppingList, undoAddToShoppingList } from "@/lib/coach/apply-shopping";
export { applySaveRecipe, undoSaveRecipe } from "@/lib/coach/apply-recipe";
export { applySetShoppingFocus, undoSetShoppingFocus } from "@/lib/coach/apply-shopping-focus";

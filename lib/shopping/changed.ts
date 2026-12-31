/** Something outside the Shop page changed the list or the kitchen, such as the coach. An open Shop page reads both again.
 * `periodId` is the list that new foods went on: the page shows that one, and offers none of them a second time. */
export const SHOPPING_CHANGED = "shopping-changed";
export const shoppingChanged = (periodId?: string) => { window.dispatchEvent(new CustomEvent(SHOPPING_CHANGED, { detail: periodId })); };

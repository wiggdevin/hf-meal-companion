/** Something outside the Shop page changed the list or the kitchen, such as the coach. An open Shop page reads both again. */
export const SHOPPING_CHANGED = "shopping-changed";
export const shoppingChanged = () => { window.dispatchEvent(new Event(SHOPPING_CHANGED)); };

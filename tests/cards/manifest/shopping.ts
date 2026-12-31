import { card as c, type CardManifestEntry } from "../manifest";
const SHOP = "tests/shop/card-budget.test.tsx", D = "components/shopping/";
export const SHOPPING_CARDS: CardManifestEntry[] = [
  c("components/today/ShoppingTodayCard.tsx", "ShoppingTodayCard", "tests/today/shopping-today-card.test.tsx", "to buy", "off",
    "no list"),
  c(D + "WeekCard.tsx", "WeekCard", SHOP, "nothing on the list", "left to buy", "store picked", "all is picked up"),
  c(D + "KitchenSheet.tsx", "KitchenSheet", SHOP, "still have it", "photo step", "remove fails", "recall report"),
  c(D + "PantryPanel.tsx", "PantryPanel", SHOP, "your kitchen", "remove fails", "recall report"),
  c(D + "receipts/ReceiptsSheet.tsx", "ReceiptsSheet", "tests/shopping/receipts-sheet.test.tsx", "says what happens to the photo first",
    "asks for the store and the day", "could not be read", "off until the person turns it on", "each one can be removed", "could not be removed"),
  c(D + "SavedListsSheet.tsx", "SavedListsSheet", "tests/shopping/saved-list-switcher.test.tsx", "names the open list",
    "opens another", "starts a named one", "renames", "asks before it deletes", "changed elsewhere"),
];

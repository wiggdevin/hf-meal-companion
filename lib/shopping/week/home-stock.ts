import { isPantryStockFresh } from "@/lib/shopping/aggregate";
import { pantryAmountCounts } from "@/lib/shopping/focus";
import type { PantryItem } from "@/lib/shopping/types";
import { isCooked, type HomeStock } from "@/lib/shopping/week/foods";

/** What the kitchen holds, for a list of what to buy. A food that is used up is not at home, and one that can be used up by now is only a reason to look. */
export const homeStock = (pantry: readonly PantryItem[], today: string): HomeStock[] => pantry.filter((i) => i.unsure || pantryAmountCounts(i.confirmedGrams)).map((i) =>
  ({ name: i.name, grams: i.confirmedGrams, fresh: !i.unsure && isPantryStockFresh(i, today), cooked: isCooked({ name: i.name, cooked: i.identity.purchaseState === "cooked" || undefined }) }));

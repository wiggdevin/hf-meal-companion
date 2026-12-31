"use client";

import { displayName } from "@/lib/coach/actions/copy";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { baseFoodName, familyForms } from "@/lib/foods/base-name";
import { readFoodMembership } from "@/lib/foods/prefs-client";
import { getFoods } from "@/lib/store";

const quoted = (name: string) => `"${name}"`;
/** One mark that holds a food: under the food's own name (`own`), or under another form of it. `ids` are the foods of this phone that carry it,
 *  and `says` names each of them, because they all come off with it: "Peppers, hot chili" and "Peppers, sweet, red". */
export type HoldingMark = { name: string; own: boolean; ids: string[]; says: string[]; note: string | null };
/** The marks that hold this food. "Eggs" on a list holds "Egg" too, as it does in the plan. */
export function marksOf(h: AccountHandle, name: string, status: "eats" | "avoid"): HoldingMark[] {
  const family = baseFoodName(name), foods = Object.values(getFoods()).filter((food) => food.status === status);
  return familyForms(family).flatMap((form) => {
    const own = form === family, mark = readFoodMembership(h.userId, own ? name : form);
    const mine = foods.filter((food) => baseFoodName(food.name) === form);
    if (!form || (mine.length === 0 && mark?.status !== status)) return [];
    const others = [...new Set(mine.map((food) => food.name))].filter((one) => !own || (one !== name && one.trim().toLowerCase() !== form));
    return [{ name: own ? name : others[0] ?? displayName(form), own, ids: mine.map((food) => food.id), note: mark?.note ?? null,
      says: own ? [name, ...others.map(quoted)] : (others.length ? others : [displayName(form)]).map(quoted) }];
  });
}
export const nameOnAvoid = (h: AccountHandle, name: string) => marksOf(h, name, "avoid").length > 0;

/** The names on Avoid that hold it for the account in use, for a question that is put before anything is written. */
export const heldHere = (name: string): string[] => {
  const account = currentAccountOrNull();
  return account === null ? [] : marksOf(account, name, "avoid").flatMap((mark) => mark.says);
};
export const onAvoidHere = (name: string) => heldHere(name).length > 0;

export class FavorNeedsConfirm extends Error {
  constructor(name: string) { super(`${name} is on your Avoid list now.`); this.name = "FavorNeedsConfirm"; }
}

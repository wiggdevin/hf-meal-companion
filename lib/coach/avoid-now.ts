"use client";

import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { baseFoodName, familyForms, sameFamily } from "@/lib/foods/base-name";
import { readFoodMembership } from "@/lib/foods/prefs-client";
import { getFoods } from "@/lib/store";

/** "Eggs" on Avoid holds "Egg" too, as it does in the plan. */
export const nameOnAvoid = (h: AccountHandle, name: string) =>
  [name, ...familyForms(baseFoodName(name))].some((one) => readFoodMembership(h.userId, one)?.status === "avoid")
  || Object.values(getFoods()).some((food) => food.status === "avoid" && sameFamily(food.name, name));

/** The same for the account in use, for a question that is put before anything is written. */
export const onAvoidHere = (name: string) => {
  const account = currentAccountOrNull();
  return account !== null && nameOnAvoid(account, name);
};

export class FavorNeedsConfirm extends Error {
  constructor(name: string) { super(`${name} is on your Avoid list now.`); this.name = "FavorNeedsConfirm"; }
}

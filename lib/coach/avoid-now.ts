"use client";

import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { sameBaseName } from "@/lib/foods/base-name";
import { readFoodMembership } from "@/lib/foods/prefs-client";
import { getFoods } from "@/lib/store";

export const nameOnAvoid = (h: AccountHandle, name: string) =>
  readFoodMembership(h.userId, name)?.status === "avoid"
  || Object.values(getFoods()).some((food) => food.status === "avoid" && sameBaseName(food.name, name));

/** The same for the account in use, for a question that is put before anything is written. */
export const onAvoidHere = (name: string) => {
  const account = currentAccountOrNull();
  return account !== null && nameOnAvoid(account, name);
};

export class FavorNeedsConfirm extends Error {
  constructor(name: string) { super(`${name} is on your Avoid list now.`); this.name = "FavorNeedsConfirm"; }
}

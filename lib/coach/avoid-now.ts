"use client";

import type { AccountHandle } from "@/lib/device/account";
import { sameBaseName } from "@/lib/foods/base-name";
import { readFoodMembership } from "@/lib/foods/prefs-client";
import { getFoods } from "@/lib/store";

export const nameOnAvoid = (h: AccountHandle, name: string) =>
  readFoodMembership(h.userId, name)?.status === "avoid"
  || Object.values(getFoods()).some((food) => food.status === "avoid" && sameBaseName(food.name, name));

export class FavorNeedsConfirm extends Error {
  constructor(name: string) { super(`${name} is on your Avoid list now.`); this.name = "FavorNeedsConfirm"; }
}

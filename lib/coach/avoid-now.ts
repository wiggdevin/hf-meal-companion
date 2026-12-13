"use client";

/**
 * Whether a food is on this account's Avoid list NOW, as far as this phone knows (F-119, JG-001,
 * JG-002). One predicate for every Dash path that writes a food, so a Favored mark, a plan meal and
 * a recipe can never disagree. An Avoid mark covers the food's name family (lib/foods/base-name.ts),
 * so "Rice, white" on Avoid also holds "Rice, brown, cooked". It reads the phone only, so it counts
 * offline too.
 */
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { sameBaseName } from "@/lib/foods/base-name";
import { currentPrefStatus, readFoodMembership } from "@/lib/foods/prefs-client";
import { getFoods } from "@/lib/store";

/** By name: this device's latest mark for the family, or the Foods list's own row. */
export function nameOnAvoid(h: AccountHandle, name: string): boolean {
  return readFoodMembership(h.userId, name)?.status === "avoid"
    || Object.values(getFoods()).some((food) => food.status === "avoid" && sameBaseName(food.name, name));
}

/** By the grounded ref's synced mark, or by name. Throws when the account changed during the read. */
export async function onAvoidNow(
  h: AccountHandle, food: { foodRefId: string; name: string },
): Promise<boolean> {
  const pref = await currentPrefStatus(food.foodRefId, h);
  assertCurrent(h);
  return pref?.status === "avoid" || nameOnAvoid(h, food.name);
}

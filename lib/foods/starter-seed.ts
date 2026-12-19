"use client";

import { accountHandle, accountKey, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import { browserClient } from "@/lib/supabase/client";
import { loadStore } from "@/lib/store";
import type { Profile } from "@/lib/constraints-client";
import type { Store } from "@/lib/types";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { persistStarterSelection } from "@/lib/foods/starter-client";
import { initialStarterSelection, starterChoices, type Starter } from "@/lib/foods/starter";

const MARKER = "starter-suggestions-seeded-v1";
const SEED_FLOOR = 2;
const pending = new Map<string, Promise<boolean>>();

export type SeedDependencies = {
  store: () => Store; remoteHasFoods: (h: AccountHandle) => Promise<boolean | null>;
  persist: typeof persistStarterSelection; storage: Pick<Storage, "getItem" | "setItem">;
};

export async function remoteHasFoods(h: AccountHandle): Promise<boolean | null> {
  const client = browserClient();
  // Include soft-deleted rows so another device cannot resurrect cleared starter choices.
  const foods = await withAccount(h, (owner) => client.from("user_foods").select("id").eq("user_id", owner).limit(1));
  if (foods.error) return null;
  const prefs = await withAccount(h, (owner) => client.from("user_food_prefs").select("food_ref_id").eq("user_id", owner).limit(1));
  return prefs.error ? null : (foods.data?.length ?? 0) > 0 || (prefs.data?.length ?? 0) > 0;
}

const strictSeedSelection = (ids: readonly string[], choices: readonly Starter[]) => {
  const selected = new Set(ids);
  return (["protein", "carb", "fat"] as const).every((role) => {
    const ofRole = choices.filter((i) => i.role === role);
    return ofRole.length >= SEED_FLOOR && ofRole.filter((i) => selected.has(i.id)).length >= SEED_FLOOR;
  });
};

const defaults: SeedDependencies = {
  store: loadStore, remoteHasFoods, persist: persistStarterSelection,
  storage: typeof localStorage === "undefined" ? { getItem: () => null, setItem: () => {} } : localStorage,
};

export function seedZeroFoodAccount(profile: Profile, instances: readonly ProfileInstance[] = [], deps: SeedDependencies = defaults): Promise<boolean> {
  const h = accountHandle();
  const current = pending.get(h.userId);
  if (current) return current;
  const work = (async () => {
    const store = deps.store();
    if (!store.settings.ruleReviewReady || !store.settings.onboardedAt || !store.settings.activeTargetProfile) return false;
    const marker = accountKey(h, MARKER);
    const state = deps.storage.getItem(marker);
    if (state === "complete" || (state && state !== "pending")) return false;
    if (state !== "pending" || Object.keys(store.foods).length === 0) {
      if (Object.keys(store.foods).length > 0) return false;
      const hasFoods = await deps.remoteHasFoods(h);
      assertCurrent(h);
      if (hasFoods !== false) return false;
    }
    const flags = store.settings.dietPrefs?.flags ?? [];
    const choices = starterChoices(flags, profile, instances);
    const marks = initialStarterSelection(flags, profile, store.settings.dietPrefs?.text ?? "", instances);
    const eats = Object.entries(marks).filter(([, m]) => m === "eats").map(([id]) => id);
    if (!strictSeedSelection(eats, choices)) return false;
    if (state !== "pending") deps.storage.setItem(marker, "pending");
    await deps.persist(marks, choices, undefined, "suggested", flags);
    assertCurrent(h);
    deps.storage.setItem(marker, "complete");
    return true;
  })().finally(() => pending.delete(h.userId));
  pending.set(h.userId, work);
  return work;
}

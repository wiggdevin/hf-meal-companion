"use client";

import { accountFetch, accountHandle, accountJson, assertCurrent, currentAccountOrNull } from "@/lib/device/account";
import { loadConstraints } from "@/lib/constraints-client";
import { fetchProfileInstances } from "@/lib/profile/instances-client";
import { loadRuleReview } from "@/lib/rule-review-client";
import { loadStore, saveStoreFor } from "@/lib/store";
import { seedZeroFoodAccount } from "@/lib/foods/starter-seed";
import { drainWorldOpenPending, markWorldOpenPending } from "@/lib/foods/world-open-client";

export type StarterGate = "ready" | "review" | "unavailable";
type FoodWorldRead = { seed: boolean; openDefaultPending: boolean };
const UNKNOWN: FoodWorldRead = { seed: false, openDefaultPending: false };

async function recipeAccess(account: ReturnType<typeof accountHandle>): Promise<boolean | null> {
  try {
    const res = await accountFetch(account, "/api/recipes/access", { cache: "no-store" }, { budget: "prefs" });
    if (!res.ok) return null;
    const body = await accountJson<{ enabled?: unknown }>(account, res);
    return typeof body?.enabled === "boolean" ? body.enabled : null;
  } catch { return null; }
}

async function foodWorld(account: ReturnType<typeof accountHandle>): Promise<FoodWorldRead> {
  try {
    const res = await accountFetch(account, "/api/foods/world", { cache: "no-store" }, { budget: "prefs" });
    if (!res.ok) return UNKNOWN;
    const body = await accountJson<{ world?: unknown; starterSeed?: unknown; openDefaultPending?: unknown }>(account, res);
    return {
      seed: body?.world === "closed" && body.starterSeed === true,
      openDefaultPending: body?.world === "closed" && body.openDefaultPending === true,
    };
  } catch { return UNKNOWN; }
}

export async function refreshStarterGate(): Promise<StarterGate> {
  const h = accountHandle();
  const setReady = (ready: boolean) => {
    assertCurrent(h);
    const store = loadStore();
    saveStoreFor(h, { ...store, settings: { ...store.settings, ruleReviewReady: ready } }, { silent: true });
  };
  try {
    setReady(false);
    const [review, constraints, profiles, access, world] = await Promise.all([
      loadRuleReview({ account: h }), loadConstraints({ account: h }), fetchProfileInstances(h),
      recipeAccess(h), foodWorld(h),
    ]);
    assertCurrent(h);
    if (world.openDefaultPending) {
      void markWorldOpenPending(h).then(() => drainWorldOpenPending(h)).catch(() => undefined);
    }
    if (!review || !constraints || !profiles) return "unavailable";
    if (review.required) return "review";
    if (access === null) return "unavailable";
    setReady(true);
    if (!access && world.seed) await seedZeroFoodAccount(constraints.profile, profiles.instances).catch(() => false);
    assertCurrent(h);
    return "ready";
  } catch {
    if (currentAccountOrNull()?.userId === h.userId) setReady(false);
    return "unavailable";
  }
}

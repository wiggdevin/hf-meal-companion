"use client";

import { useEffect, useState } from "react";
import { currentAccountKey, useAccountKey } from "@/components/Onboarding/v2/account-key";
import { accountHandle } from "@/lib/device/account";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import type { PreviewAccount } from "@/lib/onboarding/plan-preview";
import { defaultStore, loadStore } from "@/lib/store";

type PreviewAccountReads = { store: typeof loadStore; eligible: typeof loadEligibleLocalFoodIds };
const defaultReads: PreviewAccountReads = { store: loadStore, eligible: loadEligibleLocalFoodIds };

async function readPreviewAccount(reads: PreviewAccountReads = defaultReads): Promise<PreviewAccount> {
  let store: ReturnType<typeof loadStore>;
  try { store = reads.store(); } catch { store = defaultStore(); }
  if (!Object.values(store.foods).some((f) => f.status === "eats")) return { store, verified: null };
  try { return { store, verified: await reads.eligible(accountHandle(), store.foods) }; }
  catch { return { store, verified: null }; }
}

/** Loads the bound account's store/verified Eats while enabled; clears on close or switch. */
export function usePreviewAccount(enabled: boolean, reads: PreviewAccountReads = defaultReads): PreviewAccount | null {
  const accountKey = useAccountKey();
  const [answer, setAnswer] = useState<{ key: string; account: PreviewAccount } | null>(null);
  useEffect(() => {
    if (!enabled || accountKey === null) return;
    let live = true;
    void readPreviewAccount(reads).then((value) => {
      if (live && currentAccountKey() === accountKey) setAnswer({ key: accountKey, account: value });
    });
    return () => { live = false; setAnswer(null); };
  }, [enabled, reads, accountKey]);
  return enabled && answer !== null && answer.key === accountKey ? answer.account : null;
}

"use client";
import { useEffect, useState } from "react";
import { accountFetch, accountJson, currentAccountOrNull } from "@/lib/device/account";
import type { LifeStage } from "./dri";

/** Pregnancy and breastfeeding are recorded only on the server. Until it answers, or offline, the card names the values it uses. */
export function useLifeStages(accountId: string | null, ask: boolean): readonly LifeStage[] {
  const [known, setKnown] = useState<{ accountId: string; stages: LifeStage[] } | null>(null);
  useEffect(() => {
    const h = currentAccountOrNull();
    if (!ask || !h || h.userId !== accountId) return;
    let live = true;
    void accountFetch(h, "/api/nutrition/life-stage", { cache: "no-store" }).then(async (res) => {
      if (!res.ok) return;
      const { stages } = await accountJson<{ stages?: LifeStage[] }>(h, res);
      if (live && Array.isArray(stages)) setKnown({ accountId, stages });
    }).catch(() => undefined);
    return () => { live = false; };
  }, [accountId, ask]);
  return ask && known && known.accountId === accountId ? known.stages : [];
}

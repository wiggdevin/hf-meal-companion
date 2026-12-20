"use client";
import { useEffect, useState } from "react";
import type { ProposeResponse } from "@/lib/capture/types";
import { getRevision, type CachedPortion, type CachedRevision } from "@/lib/db/catalog-cache";
import { getFoodDetail, toCachedRevision } from "@/lib/catalog-client";
import { assertCurrent, currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import { browserClient } from "@/lib/supabase/client";
type Bundle = {
  portions: Record<number, CachedPortion[]>; revisions: Record<number, CachedRevision>;
  alternativeRevisions: Record<string, CachedRevision>;
};
const EMPTY: Bundle = { portions: {}, revisions: {}, alternativeRevisions: {} };
async function captureRevision(id: number, account: AccountHandle): Promise<CachedRevision | undefined> {
  const cached = await getRevision(id, account).catch(() => undefined);
  if (cached) return cached;
  const { data } = await withAccount(account, () => browserClient().from("catalog_food_revisions")
    .select("catalog_food_id").eq("id", id).maybeSingle());
  const foodId = (data as { catalog_food_id: number } | null)?.catalog_food_id;
  if (!foodId) return undefined;
  const res = await getFoodDetail(foodId, { revisionId: id, account });
  return res.kind === "cached" ? res.revision
    : res.kind === "ok" && res.detail.revisionId === id ? toCachedRevision(res.detail) : undefined;
}
export function useCaptureRevisions(draft: ProposeResponse | null): Bundle {
  const [account, setAccount] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [loaded, setLoaded] = useState<(Bundle & { account: AccountHandle; draft: ProposeResponse }) | null>(null);
  useEffect(() => {
    const offGone = onAccountGone(() => setAccount(null)), offReady = onAccountReady(setAccount);
    return () => { offGone(); offReady(); };
  }, []);
  useEffect(() => {
    let live = true; if (!draft || !account) return () => { live = false; };
    void (async () => {
      const portions: Bundle["portions"] = {}, revisions: Bundle["revisions"] = {};
      const alternativeRevisions: Bundle["alternativeRevisions"] = {};
      for (const item of draft.items) {
        if (item.catalogFoodRevisionId !== null) {
          const rev = await captureRevision(item.catalogFoodRevisionId, account).catch(() => undefined);
          if (rev?.revision_id === item.catalogFoodRevisionId) {
            revisions[item.seq] = rev;
            const usable = rev.portions.filter((p) => Number.isFinite(p.gramWeight) && p.gramWeight > 0);
            if (usable.length) portions[item.seq] = usable;
          }
        }
        await Promise.all(item.alternatives.map(async (c) => {
          if (!c.catalogFoodRevisionId) return;
          const rev = await captureRevision(c.catalogFoodRevisionId, account).catch(() => undefined);
          if (rev?.revision_id === c.catalogFoodRevisionId) alternativeRevisions[c.foodRefId] = rev;
        }));
      }
      if (!live) return;
      try { assertCurrent(account); } catch { return; }
      setLoaded({ account, draft, portions, revisions, alternativeRevisions });
    })();
    return () => { live = false; };
  }, [draft, account]);
  const cur = currentAccountOrNull();
  return account && cur && loaded && loaded.draft === draft && loaded.account.epoch === account.epoch
    && account.epoch === cur.epoch && account.userId === cur.userId
    ? { portions: loaded.portions, revisions: loaded.revisions, alternativeRevisions: loaded.alternativeRevisions } : EMPTY;
}

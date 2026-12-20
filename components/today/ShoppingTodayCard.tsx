"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ShoppingBasket } from "lucide-react";
import { onAccountGone, onAccountReady } from "@/lib/device/account";
import { getShoppingPeriod, listShoppingPeriods } from "@/lib/shopping-client";
import type { ShoppingLine } from "@/lib/shopping/types";
import RuleMark from "@/components/ui/RuleMark";
import { ruleMarkReason } from "@/lib/rule-mark";
import { currentWindowChecked } from "@/lib/shopping/labels";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import type { RuleMark as RuleMarkValue } from "@/lib/types";

export async function openShoppingItems(today: string): Promise<ShoppingLine[]> {
  const covering = currentShoppingPeriod(await listShoppingPeriods(today, today), today);
  if (!covering) return [];
  const { lines, purchaseWindows = [] } = await getShoppingPeriod(covering.id);
  return lines.filter((l) => !l.checked && currentWindowChecked(l.id, purchaseWindows, today) !== true);
}
export function listRuleMark(items: readonly ShoppingLine[]): RuleMarkValue | null {
  const marks = items.flatMap((l) => (l.ruleMark ? [l.ruleMark] : []));
  if (marks.length <= 1) return marks[0] ?? null;
  const blocked = marks.filter((m) => m.verdict === "blocked").length, unknown = marks.length - blocked;
  const cnt = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
  const parts = [blocked > 0 && `${cnt(blocked)} off your food rules`, unknown > 0 && `${cnt(unknown)} to check`].filter(Boolean).join(", ");
  return { verdict: blocked > 0 ? "blocked" : "unknown", reason: `${parts[0]!.toUpperCase()}${parts.slice(1)}.` };
}

/** Today card showing remaining items on the current shopping list with aggregated rule mark. */
export default function ShoppingTodayCard({ enabled, today }: { enabled: boolean; today: string }) {
  const [items, setItems] = useState<ShoppingLine[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true, serial = 0;
    const read = () => {
      const mine = ++serial;
      void openShoppingItems(today).then((n) => { if (live && mine === serial) setItems(n); })
        .catch(() => { if (live && mine === serial) setItems([]); });
    };
    const onVis = () => { if (document.visibilityState === "visible") read(); };
    document.addEventListener("visibilitychange", onVis);
    const gone = onAccountGone(() => { serial += 1; setItems([]); }), ready = onAccountReady(read);
    return () => { live = false; document.removeEventListener("visibilitychange", onVis); gone(); ready(); };
  }, [enabled, today]);
  if (!enabled || items.length === 0) return null;
  const names = items.slice(0, 3).map((l) => l.name).join(", "), mark = listRuleMark(items);
  return <div className="shell"><Link href="/shop" className="tap surface flex min-h-12 items-center gap-3 px-5 py-4">
    <ShoppingBasket size={20} aria-hidden="true" className="shrink-0 text-charcoal" />
    <span className="flex min-w-0 flex-col">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-body-md font-medium text-charcoal">{items.length} to buy</span>
        <RuleMark mark={mark} variant="tag" />
      </span>
      <span className="truncate text-tiny text-muted">{names}{items.length > 3 ? ` and ${items.length - 3} more` : ""}</span>
      {mark && <span aria-hidden="true" className="break-words text-tiny text-muted">{ruleMarkReason(mark)}</span>}
    </span>
  </Link></div>;
}

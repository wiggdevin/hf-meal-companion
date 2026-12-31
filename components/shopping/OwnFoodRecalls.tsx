"use client";
import { useEffect, useState } from "react";
import RecallReport from "@/components/shopping/RecallReport";
import Notice from "@/components/ui/Notice";
import type { AccountHandle } from "@/lib/device/account";
import { shoppingDate } from "@/lib/shopping/labels";
import type { OwnFoodReport } from "@/lib/shopping/recall-alerts";
import { keepSeen, loadOwnFoodReports, unseenReports } from "@/lib/shopping/recall-client";

const NONE: readonly OwnFoodReport[] = [];
/** FDA reports on products the person ate or saved, until they say that they read them. `shown`: food references whose report is on the page already.
 * `onRead`: the button goes with the reports, so the page has to say where a keyboard goes on. */
export default function OwnFoodRecalls({ account, shown, onRead, load = loadOwnFoodReports }: { account: AccountHandle; shown: ReadonlySet<string>; onRead?: () => void; load?: typeof loadOwnFoodReports }) {
  const [all, setAll] = useState(NONE);
  useEffect(() => {
    let live = true;
    load(account).then((foods) => { if (live) setAll(unseenReports(account, foods)); }, () => undefined);
    return () => { live = false; };
  }, [account, load]);
  const foods = all.filter((food) => !shown.has(food.id));
  if (!foods.length) return null;
  return <section aria-label="Recall reports on your food" className="flex flex-col gap-3">
    <Notice tone="attention" title={foods.length === 1 ? "A recall report names a product you had or saved." : `Recall reports name ${foods.length} products you had or saved.`}
      action={{ label: "Got it", onClick: () => { keepSeen(account, foods); setAll(NONE); onRead?.(); } }} />
    <ul className="m-0 flex list-none flex-col gap-3 p-0">{foods.map((food) => <li key={food.id} className="flex flex-col gap-1">
      <span className="text-body">{food.name}</span>
      <span className="text-caption text-muted">{food.ateOn ? `You last had it on ${shoppingDate(food.ateOn)}` : "You saved it"}{food.alerts[0].reportDate && ` · Report of ${shoppingDate(food.alerts[0].reportDate)}`}</span>
      <RecallReport name={food.name} alerts={food.alerts} />
    </li>)}</ul>
  </section>;
}

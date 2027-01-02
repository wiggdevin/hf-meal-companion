"use client";

import { useMemo, type ReactNode } from "react";
import ShoppingList from "@/components/ShoppingList";
import WeekCard, { weekArt, type WeekCardProps } from "@/components/shopping/WeekCard";
import type { Food } from "@/lib/foods";
import type { Aisle } from "@/lib/foods/aisle";
import { identityKey } from "@/lib/shopping/aggregate";
import type { ShoppingLinePatch } from "@/lib/shopping/contracts";
import { localToday, shoppingRange } from "@/lib/shopping/labels";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { PantryItem, ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { pantryNeedsReconfirm } from "@/lib/shopping/value";
import type { ShopRow } from "@/lib/shopping/week/rows";

export type ShoppingViewActions = {
  patchLine: (line: ShoppingLine, patch: ShoppingLinePatch) => Promise<ShoppingLine | void>;
  patchWindow: (window: ShoppingPurchaseWindow, checked: boolean) => Promise<ShoppingPurchaseWindow>;
  onQueued?: (line: ShopRow, checked: boolean) => void;
  confirmPantry: (line: ShoppingLine, grams: number) => Promise<void>;
  addItems: (names: string[]) => Promise<void>;
  removeLine: (line: ShoppingLine) => Promise<void>;
  removeLines?: (lines: ShoppingLine[]) => Promise<readonly ShoppingLine[]>;
};
export type ShoppingViewProps = {
  period: ShoppingPeriod | null; /** The list as `shopRows` gives it. */ lines: ShopRow[]; pantry?: PantryItem[];
  recalls?: ReadonlyMap<string, readonly RecallReportAlert[]>;
  foods?: readonly Pick<Food, "name" | "status">[]; storeName?: string | null; title?: string; attention?: ReactNode;
  arrival?: ReactNode; arrivalSignal?: number; routine?: ReactNode; ideas?: ReactNode;
  overrides?: ReadonlyMap<string, Aisle>; onMoveSection?: (name: string, section: Aisle | null) => Promise<void>;
  onStart: () => void; onStore: () => void; onAddFoods: () => void; onReceipt?: () => void; opening?: WeekCardProps["opening"]; onKitchen: (itemId: string) => void;
  onShare?: (lines: ShoppingLine[]) => void; metric?: boolean; actions: ShoppingViewActions;
  /** Watches the meals. `changed`: it asks something now, in the place of the week's card. */ changes?: ReactNode; changed?: boolean;
};
const NO_FOODS: readonly Pick<Food, "name" | "status">[] = [];

/** The whole Shop page: what to do next, the actionable list, weekly estimate & pickups, and tucked-away recipe ideas. */
export default function ShoppingView({ period, lines, pantry = [], recalls, foods = NO_FOODS, storeName = null, title,
  attention, arrival, arrivalSignal, routine, ideas, overrides, onMoveSection, onStart, onStore, onAddFoods, onReceipt, opening, onKitchen, onShare, metric, actions, changes, changed = false }: ShoppingViewProps) {
  const today = localToday(), left = lines.filter((l) => !l.checked).length;
  const art = useMemo(() => weekArt(lines.filter((l) => !l.checked && !l.ruleMark).map((l) => l.name), foods), [foods, lines]);
  const pantryCheckAction = (line: ShoppingLine) => {
    if (!line.identity) return undefined;
    const key = identityKey(line.identity), match = pantry.find((i) => identityKey(i.identity) === key && pantryNeedsReconfirm(i, today));
    return match ? () => onKitchen(match.id) : undefined;
  };
  return <div className="jados-shopping flex flex-col gap-4">
    {changes}
    {!changed && <WeekCard total={lines.length} left={left} storeName={storeName} art={art} onStart={onStart} onStore={onStore} onAddFoods={onAddFoods} onReceipt={onReceipt} opening={opening} />}
    <ShoppingList primaryCard title={title ?? (period ? shoppingRange(period.startDate, period.endDate) : "This week")} lines={lines}
      recalls={recalls} arrival={arrival} focusSignal={arrivalSignal} attention={attention} overrides={overrides} onShare={onShare} metric={metric}
      onMoveSection={onMoveSection ? (l, section) => onMoveSection(l.name, section) : undefined}
      onAddItems={actions.addItems} pantryCheckAction={pantryCheckAction}
      empty={<p className="m-0 text-body text-muted">Nothing here yet.</p>}
      actions={{
        // The row handed over is the newest one: its revision, or its week's, is what the server checks.
        setChecked: async (l, checked) => (l.week ? { ...l, checked, week: await actions.patchWindow(l.week, checked) } : actions.patchLine(l, { checked })),
        onQueued: actions.onQueued, removeLine: actions.removeLine, removeLines: actions.removeLines,
        patchLine: async (l, patch) => { await actions.patchLine(l, patch); },
        confirmPantry: actions.confirmPantry,
        pantryGrams: (l) => (l.identity ? pantry.find((i) => identityKey(i.identity) === identityKey(l.identity!))?.confirmedGrams ?? null : null),
      }} />
    {routine}
    {ideas}
  </div>;
}

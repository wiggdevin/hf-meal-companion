"use client";

import { useState, type ReactNode } from "react";
import ShoppingList, { type ShopConfig, type ShoppingListActions } from "@/components/ShoppingList";
import ShoppingPurchaseWindowCard, { type PurchaseWindowPatch } from "@/components/ShoppingPurchaseWindowCard";
import BudgetOverviewCard from "@/components/shopping/BudgetOverviewCard";
import RuleMark from "@/components/ui/RuleMark";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import type { Aisle } from "@/lib/foods/aisle";
import { shoppingDate } from "@/lib/shopping/labels";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { PriceMode, ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";

const PickSheet = lazySheet(() => import("@/components/shopping/PickSheet"), "Pick from your foods");
const BudgetSheet = lazySheet(() => import("@/components/shopping/BudgetSheet"), "Weekly budget");
const LIST_SHEETS = [PickSheet, BudgetSheet];

function daysBetween(start: string, end: string): number {
  return Math.round((new Date(`${end}T12:00:00Z`).getTime() - new Date(`${start}T12:00:00Z`).getTime()) / 86400000);
}
function weekIndex(start: string, date: string): number {
  return Math.max(0, Math.floor(daysBetween(start, date) / 7));
}

export type ListTabProps = {
  title: string;
  period: ShoppingPeriod | null;
  lines: ShoppingLine[];
  purchaseWindows: ShoppingPurchaseWindow[];
  today: string;
  monthly: boolean;
  windowed: boolean;
  weekChecked: (line: ShoppingLine) => boolean | null;
  recalls: ReadonlyMap<string, readonly RecallReportAlert[]>;
  emptyList?: ReactNode;
  attention?: ReactNode;
  overrides?: ReadonlyMap<string, Aisle>;
  onMoveSection?: (line: ShoppingLine, section: Aisle | null) => Promise<void>;
  onAddItems: (names: string[]) => Promise<void>;
  onRemoveLine: (line: ShoppingLine) => Promise<void>;
  pantryCheckAction: (line: ShoppingLine) => (() => void) | undefined;
  selectedKeys: (line: ShoppingLine) => boolean;
  onSelectedChange: (line: ShoppingLine, selected: boolean) => void;
  listActions: ShoppingListActions;
  patchWindow?: (window: ShoppingPurchaseWindow, patch: PurchaseWindowPatch) => Promise<void>;
  shop?: ShopConfig;
  prices?: PriceBookState;
  readComplete: boolean;
  onRetryPrices?: () => void;
  onSetBudget?: (amount: number | null) => Promise<void>;
  onSetCurrency?: (currency: string) => Promise<void>;
  onSetPriceMode?: (mode: PriceMode) => Promise<void>;
  onOpenStores: () => void;
};

/**
 * List tab (Blueprint §3.2): strictly <= 2 primary cards:
 *   Card 1 (`data-primary-card="list"`): Centr-style aisle-grouped list + inline add + attention row + sticky price footer.
 *   Card 2 (`data-primary-card="budget"`): BudgetOverviewCard opening lazy BudgetSheet.
 * "Pick from your foods" opens as lazy PickSheet.
 */
export default function ListTab({
  title,
  period,
  lines,
  purchaseWindows,
  today,
  monthly,
  windowed,
  weekChecked,
  recalls,
  emptyList,
  attention,
  overrides,
  onMoveSection,
  onAddItems,
  onRemoveLine,
  pantryCheckAction,
  selectedKeys,
  onSelectedChange,
  listActions,
  patchWindow,
  shop,
  prices,
  readComplete,
  onRetryPrices,
  onSetBudget,
  onSetCurrency,
  onSetPriceMode,
  onOpenStores,
}: ListTabProps) {
  const [pickOpen, setPickOpen] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  useIdlePreload(LIST_SHEETS);

  const planLines = lines.filter((line) => line.origin === "plan");
  const windows = monthly && period
    ? [...new Set(planLines.flatMap((line) => line.sources.map((source) => weekIndex(period.startDate, source.localDate))))]
      .sort((a, b) => a - b)
    : [0];

  const purchaseWindowBlock = monthly && period ? (
    <div className="flex flex-col gap-3 border-t border-hairline pt-3">
      {windowed && [...new Set(purchaseWindows.map((row) => row.windowStartDate))]
        .sort()
        .map((start, index) => (
          <section key={start} className="flex flex-col gap-2" aria-label={`Week ${index + 1}`}>
            <h3 className="m-0 text-base font-semibold">Week {index + 1} · {shoppingDate(start)}</h3>
            {purchaseWindows
              .filter((row) => row.windowStartDate === start)
              .map((row) => {
                const line = lines.find((item) => item.id === row.lineId);
                return line && patchWindow
                  ? <ShoppingPurchaseWindowCard key={row.id} window={row} line={line} onPatch={patchWindow} />
                  : null;
              })}
          </section>
        ))}
      {!windowed && windows.map((index) => (
        <section key={index} className="flex flex-col gap-2" aria-label={`Week ${index + 1}`}>
          <h3 className="m-0 text-base font-semibold">Week {index + 1}</h3>
          <ul className="m-0 list-disc pl-5 text-sm">
            {planLines.flatMap((line) => {
              const sources = line.sources.filter((source) => weekIndex(period.startDate, source.localDate) === index);
              if (!sources.length) return [];
              const known = sources.every((source) => source.requiredGrams !== null);
              const grams = known ? sources.reduce((sum, source) => sum + (source.requiredGrams ?? 0), 0) : null;
              return [(
                <li key={line.id}>
                  {line.name}: {grams === null ? "amount unknown" : `${Math.round(grams)} g needed`}
                  {line.ruleMark && <> <RuleMark mark={line.ruleMark} variant="tag" className="align-middle" /></>}
                </li>
              )];
            })}
          </ul>
        </section>
      ))}
      <p className="ground-muted m-0 text-sm">
        {windowed
          ? "Tick plan items off week by week above; the list covers the full period."
          : "Buy amounts and ticks cover the whole month. Week-by-week amounts aren't ready yet."}
      </p>
    </div>
  ) : null;

  function focusLine(lineId: string) {
    const el = document.querySelector<HTMLElement>(`[data-line-id="${lineId}"]`);
    if (!el) return;
    el.scrollIntoView?.({ block: "center", behavior: "smooth" });
    el.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }

  return (
    <div className="flex flex-col gap-4">
      <ShoppingList
        primaryCard
        title={title}
        lines={lines}
        recalls={recalls}
        onAddItems={onAddItems}
        pantryCheckAction={pantryCheckAction}
        empty={emptyList}
        attention={attention}
        inlineFooter={purchaseWindowBlock}
        onOpenPick={() => setPickOpen(true)}
        onCompareStores={onOpenStores}
        showChecks={!windowed}
        weekChecked={weekChecked}
        overrides={overrides}
        onMoveSection={onMoveSection}
        shop={shop}
        selectedKeys={selectedKeys}
        onSelectedChange={onSelectedChange}
        actions={listActions}
      />

      <BudgetOverviewCard
        period={period}
        lines={lines}
        windows={windowed ? purchaseWindows : []}
        prices={prices ?? { status: "off", quotes: [] }}
        readComplete={readComplete}
        today={today}
        onRetryPrices={onRetryPrices}
        onOpenSheet={() => setBudgetOpen(true)}
        onQuickSetBudget={period && onSetBudget ? (amount) => onSetBudget(amount) : undefined}
      />

      {pickOpen && (
        <PickSheet
          lines={lines}
          overrides={overrides}
          onAdd={onAddItems}
          onRemove={onRemoveLine}
          onClose={() => setPickOpen(false)}
        />
      )}

      {budgetOpen && period && (
        <BudgetSheet
          period={period}
          lines={lines}
          windows={windowed ? purchaseWindows : []}
          prices={prices ?? { status: "off", quotes: [] }}
          readComplete={readComplete}
          today={today}
          onSetBudget={onSetBudget}
          onSetCurrency={onSetCurrency}
          onSetPriceMode={onSetPriceMode}
          onSelectLine={focusLine}
          onClose={() => setBudgetOpen(false)}
        />
      )}
    </div>
  );
}

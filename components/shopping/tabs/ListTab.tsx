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
const weekOf = (start: string, date: string) => Math.max(0, Math.floor(
  Math.round((new Date(`${date}T12:00:00Z`).getTime() - new Date(`${start}T12:00:00Z`).getTime()) / 86400000) / 7));

export type ListTabProps = {
  title: string; period: ShoppingPeriod | null; lines: ShoppingLine[]; purchaseWindows: ShoppingPurchaseWindow[];
  today: string; monthly: boolean; windowed: boolean; weekChecked: (line: ShoppingLine) => boolean | null;
  recalls: ReadonlyMap<string, readonly RecallReportAlert[]>; emptyList?: ReactNode; attention?: ReactNode;
  overrides?: ReadonlyMap<string, Aisle>; onMoveSection?: (line: ShoppingLine, section: Aisle | null) => Promise<void>;
  onAddItems: (names: string[]) => Promise<void>; onRemoveLine: (line: ShoppingLine) => Promise<void>;
  pantryCheckAction: (line: ShoppingLine) => (() => void) | undefined;
  selectedKeys: (line: ShoppingLine) => boolean; onSelectedChange: (line: ShoppingLine, selected: boolean) => void;
  listActions: ShoppingListActions; patchWindow?: (w: ShoppingPurchaseWindow, patch: PurchaseWindowPatch) => Promise<void>;
  shop?: ShopConfig; prices?: PriceBookState; readComplete: boolean; onRetryPrices?: () => void;
  onSetBudget?: (a: number | null) => Promise<void>; onSetCurrency?: (c: string) => Promise<void>;
  onSetPriceMode?: (m: PriceMode) => Promise<void>; onOpenStores: () => void;
};

/** List tab: aisle-grouped ShoppingList + BudgetOverviewCard, with lazy PickSheet and BudgetSheet. */
export default function ListTab(p: ListTabProps) {
  const [pickOpen, setPickOpen] = useState(false); const [budgetOpen, setBudgetOpen] = useState(false);
  useIdlePreload([PickSheet, BudgetSheet]);
  const prices = p.prices ?? { status: "off" as const, quotes: [] };
  const planLines = p.lines.filter((l) => l.origin === "plan"); const winList = p.windowed ? p.purchaseWindows : [];
  const winBlock = p.monthly && p.period ? <div className="flex flex-col gap-3 border-t border-hairline pt-3">
    {p.windowed ? [...new Set(p.purchaseWindows.map((r) => r.windowStartDate))].sort().map((start) => ({ start, week: `Week ${weekOf(p.period!.startDate, start) + 1}` })).map(({ start, week }) => (
      <section key={start} className="flex flex-col gap-2" aria-label={week}>
        <h3 className="m-0 text-base font-semibold">{week} · {shoppingDate(start)}</h3>
        {p.purchaseWindows.filter((r) => r.windowStartDate === start).map((r) => {
          const line = p.lines.find((it) => it.id === r.lineId);
          return line && p.patchWindow ? <ShoppingPurchaseWindowCard key={r.id} window={r} line={line} onPatch={p.patchWindow} /> : null;
        })}</section>
    )) : [...new Set(planLines.flatMap((l) => l.sources.map((s) => weekOf(p.period!.startDate, s.localDate))))].sort((a, b) => a - b)
      .map((idx) => <section key={idx} className="flex flex-col gap-2" aria-label={`Week ${idx + 1}`}>
        <h3 className="m-0 text-base font-semibold">Week {idx + 1}</h3>
        <ul className="m-0 list-disc pl-5 text-sm">{planLines.flatMap((l) => {
          const src = l.sources.filter((s) => weekOf(p.period!.startDate, s.localDate) === idx); if (!src.length) return [];
          const g = src.every((s) => s.requiredGrams !== null) ? src.reduce((sum, s) => sum + (s.requiredGrams ?? 0), 0) : null;
          return [<li key={l.id}>{l.name}: {g === null ? "amount unknown" : `${Math.round(g)} g needed`}
            {l.ruleMark && <> <RuleMark mark={l.ruleMark} variant="tag" className="align-middle" /></>}</li>];
        })}</ul></section>)}
    <p className="ground-muted m-0 text-sm">{p.windowed ? "Tick plan items off week by week above; the list covers the full period."
      : "Buy amounts and ticks cover the whole month. Week-by-week amounts aren't ready yet."}</p>
  </div> : null;
  const focusLine = (id: string) => {
    const el = document.querySelector<HTMLElement>(`[data-line-id="${id}"]`);
    el?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    el?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  };
  return <div className="flex flex-col gap-4">
    <ShoppingList primaryCard title={p.title} lines={p.lines} recalls={p.recalls} onAddItems={p.onAddItems}
      pantryCheckAction={p.pantryCheckAction} empty={p.emptyList} attention={p.attention} inlineFooter={winBlock}
      onOpenPick={() => setPickOpen(true)} onCompareStores={p.onOpenStores} showChecks={!p.windowed} weekChecked={p.weekChecked}
      overrides={p.overrides} onMoveSection={p.onMoveSection} shop={p.shop} selectedKeys={p.selectedKeys}
      onSelectedChange={p.onSelectedChange} actions={p.listActions} />
    <BudgetOverviewCard period={p.period} lines={p.lines} windows={winList} prices={prices} readComplete={p.readComplete}
      today={p.today} onRetryPrices={p.onRetryPrices} onOpenSheet={() => setBudgetOpen(true)}
      onQuickSetBudget={p.period && p.onSetBudget ? (a) => p.onSetBudget!(a) : undefined} />
    {pickOpen && <PickSheet lines={p.lines} overrides={p.overrides} onAdd={p.onAddItems}
      onRemove={p.onRemoveLine} onClose={() => setPickOpen(false)} />}
    {budgetOpen && p.period && <BudgetSheet period={p.period} lines={p.lines} windows={winList} prices={prices}
      readComplete={p.readComplete} today={p.today} onSetBudget={p.onSetBudget} onSetCurrency={p.onSetCurrency}
      onSetPriceMode={p.onSetPriceMode} onSelectLine={focusLine} onClose={() => setBudgetOpen(false)} />}
  </div>;
}

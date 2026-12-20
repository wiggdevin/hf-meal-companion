"use client";
import { useMemo, useState, type ReactNode, type RefObject } from "react";
import { Plus, Sparkles } from "lucide-react";
import BuildListSlot from "@/components/shopping/BuildListSlot";
import PlanSheet from "@/components/shopping/PlanSheet";
import { ShopCard, TabActionRow } from "@/components/shopping/shared";
import type { ShoppingPreviewData } from "@/components/ShoppingPreview";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import type { RecipeCatalogReader } from "@/lib/recipe-catalog-client";
import type { ShoppingDraft } from "@/lib/shopping/contracts";
import { mealLabel, shoppingDate } from "@/lib/shopping/labels";
import type { IngredientIdentity, PantryItem, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";

const IdeasSheet = lazySheet(() => import("@/components/shopping/IdeasSheet"), "Ideas from what you have");
function groupMeals(lines: readonly ShoppingLine[]) {
  const byDate = new Map<string, Map<string, Set<string>>>();
  for (const l of lines) if (l.origin === "plan") for (const s of l.sources) {
    let day = byDate.get(s.localDate); if (!day) byDate.set(s.localDate, day = new Map());
    let set = day.get(s.slotId); if (!set) day.set(s.slotId, set = new Set()); set.add(l.id);
  }
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, slots]) => ({
    date, label: shoppingDate(date),
    slots: [...slots.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, s]) => `${mealLabel(id)} (${s.size})`).join(" · "),
  }));
}
export type PlanTabProps = {
  period: ShoppingPeriod | null; lines: ShoppingLine[]; pantry: PantryItem[]; today: string;
  draft: ShoppingDraft; onDraftChange: (n: ShoppingDraft) => void; storeNotes: string;
  onStoreNotesChange?: (v: string) => void; basket: IngredientIdentity[]; onBasketChange: (n: IngredientIdentity[]) => void;
  preview: ShoppingPreviewData | null; onPreview: () => void; onCancelPreview: () => void; onAccepted: () => void;
  busy: boolean; error: string | null; planNotice?: ReactNode; resultRef: RefObject<HTMLDivElement | null>;
  onAddItems: (n: string[]) => Promise<void>; recipeSearch?: RecipeCatalogReader; buildSlot?: ReactNode;
};

/** Plan tab: weekly meal rows + Ideas row, and BuildListSlot hero + Customize plan sheet. */
export default function PlanTab(props: PlanTabProps) {
  const { period, lines, pantry, today, buildSlot, onAddItems, recipeSearch, resultRef, ...planProps } = props;
  const [ideasOpen, setIdeasOpen] = useState(false); const [plannerOpen, setPlannerOpen] = useState(false);
  useIdlePreload([IdeasSheet]); const mealDays = useMemo(() => groupMeals(lines), [lines]);
  return <div className="flex flex-col gap-4">
    <ShopCard label="This week's meals" card="plan-meals">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="m-0 text-title font-semibold">This week&apos;s meals</h2>
          <p className="m-0 text-tiny text-muted">{mealDays.length > 0
            ? `${mealDays.length} planned ${mealDays.length === 1 ? "day" : "days"} feeding your list`
            : "Plan meals for the week and pull every ingredient straight to your list."}</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="primary" size="sm" leading={<Plus size={16} aria-hidden="true" />}
            onClick={() => setPlannerOpen(true)}>Add to groceries</Button>
          <Button type="button" variant="tertiary" size="sm" onClick={() => setPlannerOpen(true)}>Customize plan</Button>
        </div>
      </div>
      {mealDays.length > 0 ? <ul className="shop-divided-list m-0 flex list-none flex-col gap-2 p-0" aria-label="Planned days">
        {mealDays.map((d) => <li key={d.date} className="flex min-h-12 items-center gap-3">
          <span className="shop-meal-thumb" aria-hidden="true">{d.label.slice(0, 3)}</span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-body font-medium text-charcoal">{d.label}</span>
            <span className="truncate text-tiny text-muted">{d.slots}</span></div>
          <button type="button" aria-label={`Edit groceries for ${d.label}`} onClick={() => setPlannerOpen(true)}
            className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-charcoal">
            <Plus size={18} aria-hidden="true" /></button></li>)}
      </ul> : <p className="ground-muted m-0 text-sm">
        No planned meals on this list yet. Tap Add to groceries to choose dates and meals, or let Dash build your list below.</p>}
      <TabActionRow icon={<Sparkles size={18} aria-hidden="true" className="shrink-0 text-charcoal" />}
        title="Ideas from what you have" subtitle="Cook from pantry · Batch prep" onClick={() => setIdeasOpen(true)} />
    </ShopCard>
    <div data-primary-card="plan-build">
      {buildSlot === undefined ? <BuildListSlot periodId={period?.id ?? null} variant="hero" />
        : buildSlot || <CardFrame as="section" tone="olive" size="md" className="shop-plan-hero"
          title="Build my list" meta="Pick dates, meals, and foods to build this week's groceries." />}</div>
    {ideasOpen && <IdeasSheet lines={lines} pantry={pantry} today={today} onAddMissing={onAddItems}
      search={recipeSearch} onClose={() => setIdeasOpen(false)} />}
    {plannerOpen && <PlanSheet {...planProps} lines={lines} pantry={pantry} resultRef={resultRef}
      onClose={() => setPlannerOpen(false)} />}
  </div>;
}

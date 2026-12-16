"use client";

import { useMemo, useState, type ReactNode, type RefObject } from "react";
import { ChevronRight, Plus, Sparkles } from "lucide-react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import BuildListSlot from "@/components/shopping/BuildListSlot";
import PlanSheet from "@/components/shopping/PlanSheet";
import type { ShoppingPreviewData } from "@/components/ShoppingPreview";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import type { RecipeCatalogReader } from "@/lib/recipe-catalog-client";
import type { ShoppingDraft } from "@/lib/shopping/contracts";
import { mealLabel, shoppingDate } from "@/lib/shopping/labels";
import type { IngredientIdentity, PantryItem, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";

const IdeasSheet = lazySheet(() => import("@/components/shopping/IdeasSheet"), "Ideas from what you have");
const PLAN_SHEETS = [IdeasSheet];

type MealDayGroup = {
  date: string;
  label: string;
  slots: { slotId: string; label: string; itemCount: number }[];
};

function groupMealsByDay(lines: readonly ShoppingLine[]): MealDayGroup[] {
  const byDate = new Map<string, Map<string, Set<string>>>();
  for (const line of lines) {
    if (line.origin !== "plan") continue;
    for (const source of line.sources) {
      let dayMap = byDate.get(source.localDate);
      if (!dayMap) {
        dayMap = new Map();
        byDate.set(source.localDate, dayMap);
      }
      let items = dayMap.get(source.slotId);
      if (!items) {
        items = new Set();
        dayMap.set(source.slotId, items);
      }
      items.add(line.id);
    }
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, slotMap]) => ({
      date,
      label: shoppingDate(date),
      slots: [...slotMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([slotId, items]) => ({
          slotId,
          label: mealLabel(slotId),
          itemCount: items.size,
        })),
    }));
}

export type PlanTabProps = {
  period: ShoppingPeriod | null;
  lines: ShoppingLine[];
  pantry: PantryItem[];
  today: string;
  draft: ShoppingDraft;
  onDraftChange: (next: ShoppingDraft) => void;
  storeNotes: string;
  onStoreNotesChange?: (value: string) => void;
  basket: IngredientIdentity[];
  onBasketChange: (next: IngredientIdentity[]) => void;
  preview: ShoppingPreviewData | null;
  onPreview: () => void;
  onCancelPreview: () => void;
  onAccepted: () => void;
  busy: boolean;
  error: string | null;
  planNotice?: ReactNode;
  resultRef: RefObject<HTMLDivElement | null>;
  onAddItems: (names: string[]) => Promise<void>;
  recipeSearch?: RecipeCatalogReader;
  buildSlot?: ReactNode;
};

/**
 * Plan tab (Blueprint §3.2): strictly <= 2 primary cards:
 *   Card 1 (`data-primary-card="plan-meals"`): Recime/Crouton "This week's meals" day rows,
 *     "Add to groceries" single CTA, and "Ideas from what you have" row opening lazy IdeasSheet.
 *   Card 2 (`data-primary-card="plan-build"`): Compact BuildListCard hero with "Have Dash build my list"
 *     opening BuildFlow stepper + secondary "Customize plan" opening lazy PlanSheet.
 */
export default function PlanTab({
  period,
  lines,
  pantry,
  today,
  draft,
  onDraftChange,
  storeNotes,
  onStoreNotesChange,
  basket,
  onBasketChange,
  preview,
  onPreview,
  onCancelPreview,
  onAccepted,
  busy,
  error,
  planNotice,
  resultRef,
  onAddItems,
  recipeSearch,
  buildSlot,
}: PlanTabProps) {
  const [ideasOpen, setIdeasOpen] = useState(false);
  const [plannerOpen, setPlannerOpen] = useState(false);
  useIdlePreload(PLAN_SHEETS);

  const mealDays = useMemo(() => groupMealsByDay(lines), [lines]);

  const customizeButton = (
    <Button
      type="button"
      variant="tertiary"
      size="sm"
      onClick={() => setPlannerOpen(true)}
    >
      Customize plan
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <section className="shell" aria-label="This week's meals" data-primary-card="plan-meals">
        <div className="surface flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="m-0 text-title font-semibold">This week&apos;s meals</h2>
              <p className="m-0 text-tiny text-muted">
                {mealDays.length > 0
                  ? `${mealDays.length} planned ${mealDays.length === 1 ? "day" : "days"} feeding your list`
                  : "Plan meals for the week and pull every ingredient straight to your list."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                leading={<Plus size={16} aria-hidden="true" />}
                onClick={() => setPlannerOpen(true)}
              >
                Add to groceries
              </Button>
              {customizeButton}
            </div>
          </div>

          {mealDays.length > 0 ? (
            <ul className="shop-divided-list m-0 flex list-none flex-col gap-2 p-0" aria-label="Planned days">
              {mealDays.map((day) => (
                <li
                  key={day.date}
                  className="flex min-h-12 items-center gap-3"
                >
                  <span className="shop-meal-thumb" aria-hidden="true">
                    {day.label.slice(0, 3)}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-body font-medium text-charcoal">{day.label}</span>
                    <span className="truncate text-tiny text-muted">
                      {day.slots
                        .map((slot) => `${slot.label} (${slot.itemCount})`)
                        .join(" · ")}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label={`Edit groceries for ${day.label}`}
                    onClick={() => setPlannerOpen(true)}
                    className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-charcoal"
                  >
                    <Plus size={18} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ground-muted m-0 text-sm">
              No planned meals on this list yet. Tap Add to groceries to choose dates and meals, or let Dash build your list below.
            </p>
          )}

          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setIdeasOpen(true)}
            className="tap flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-hairline px-3 py-2 text-left"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Sparkles size={18} aria-hidden="true" className="shrink-0 text-charcoal" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-caption font-semibold text-charcoal">Ideas from what you have</span>
                <span className="truncate text-tiny text-muted">Cook from pantry · Batch prep</span>
              </span>
            </span>
            <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-muted" />
          </button>
        </div>
      </section>

      <div data-primary-card="plan-build">
        {buildSlot === undefined ? (
          <BuildListSlot periodId={period?.id ?? null} variant="hero" />
        ) : buildSlot ? (
          buildSlot
        ) : (
          <CardFrame
            as="section"
            tone="olive"
            size="md"
            className="shop-plan-hero"
            title="Build my list"
            meta="Pick dates, meals, and foods to build this week's groceries."
          />
        )}
      </div>

      {ideasOpen && (
        <IdeasSheet
          lines={lines}
          pantry={pantry}
          today={today}
          onAddMissing={onAddItems}
          search={recipeSearch}
          onClose={() => setIdeasOpen(false)}
        />
      )}

      {plannerOpen && (
        <PlanSheet
          draft={draft}
          onDraftChange={onDraftChange}
          storeNotes={storeNotes}
          onStoreNotesChange={onStoreNotesChange}
          lines={lines}
          pantry={pantry}
          basket={basket}
          onBasketChange={onBasketChange}
          preview={preview}
          onPreview={onPreview}
          onCancelPreview={onCancelPreview}
          onAccepted={onAccepted}
          busy={busy}
          error={error}
          planNotice={planNotice}
          resultRef={resultRef}
          onClose={() => setPlannerOpen(false)}
        />
      )}
    </div>
  );
}

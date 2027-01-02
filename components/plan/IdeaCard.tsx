"use client";

import type { ReactNode } from "react";
import Button from "@/components/ui/Button";
import { MealPanel } from "@/components/jados/MealPanel";
import AiLabel from "@/components/ui/AiLabel";
import type { ComposedMeal } from "@/lib/coach/compose";
import { mealProvenance } from "@/lib/coach/card-provenance";
import type { Provenance } from "@/lib/types";
import { CARD_SUMMARY, MEAL_TITLE } from "@/lib/design/meal-type";

export const PLAN_CARD = "card-sm card-ivory card-e0 flex min-w-0 flex-col border";
export const PlanHead = ({ title, className, provenance }: { title: ReactNode; className: string; provenance?: Provenance }) => (
  <div className="flex min-w-0 items-start justify-between gap-2">
    <h3 className={`m-0 min-w-0 ${className}`}>{title}</h3><AiLabel provenance={provenance} className="mt-0.5" />
  </div>
);
export default function IdeaCard({ meal, label, busy, placing, onPlace, onSkip, provenance }: {
  meal: ComposedMeal; label: string; busy: boolean; placing: boolean;
  onPlace: () => void; onSkip: () => void; provenance?: Provenance;
}) {
  return <section className={`${PLAN_CARD} generated-idea`}>
    <MealPanel titleClass={MEAL_TITLE.standard} node={{ type: "meal", name: meal.wish,
      eyebrow: label, items: meal.items.map((item) => item.name), ...meal.totals }} />
    <div className="flex min-w-0 items-start justify-between gap-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        {meal.sourceNote && <p className="m-0 truncate text-caption text-muted">{meal.sourceNote}</p>}</div>
      <AiLabel provenance={mealProvenance(meal, provenance)} className="mt-0.5" />
    </div>
    {meal.prepMinutes !== undefined && <p className="m-0 text-caption text-graphite">About {meal.prepMinutes} min</p>}
    <p className={`m-0 ${CARD_SUMMARY}`}>{meal.items.map((item) => `${item.name} ${Math.round(item.grams)} g`).join(" · ")}</p>
    <div className="flex min-w-0 gap-2">
      <Button variant="primary" disabled={busy} status={placing ? "pending" : undefined} onClick={onPlace}
        className="min-w-0 flex-1">{`Put it in ${label}`}</Button>
      <Button disabled={busy} onClick={onSkip} aria-label={`Not this: ${meal.wish}`}>Not this</Button>
    </div>
  </section>;
}

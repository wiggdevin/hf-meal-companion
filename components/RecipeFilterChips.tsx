"use client";

import Button from "@/components/ui/Button";
import { CHIP_LABELS, CUISINE_CHIPS, type RecipeChips } from "@/lib/recipes/filter-chips";

/** R4: one row of toggle chips that narrow the recipe search; the row scrolls on its x axis only. */
export default function RecipeFilterChips({ chips, cuisine, priceShown, disabled, onChips, onCuisine }: {
  chips: RecipeChips; cuisine: string; priceShown: boolean; disabled: boolean;
  onChips: (next: RecipeChips) => void; onCuisine: (next: string) => void;
}) {
  const keys = (Object.keys(CHIP_LABELS) as (keyof RecipeChips)[])
    .filter((key) => key !== "cheap" || priceShown || chips.cheap);
  const chip = (label: string, on: boolean, toggle: () => void) =>
    <Button key={label} size="sm" aria-pressed={on} variant={on ? "primary" : "secondary"}
      disabled={disabled} className="shrink-0" onClick={toggle}>{label}</Button>;
  return <div role="group" aria-label="Quick filters"
    className="-m-1.5 flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain p-1.5">
    {keys.map((key) => chip(CHIP_LABELS[key], chips[key], () => onChips({ ...chips, [key]: !chips[key] })))}
    {CUISINE_CHIPS.map((name) => {
      const on = cuisine.trim().toLowerCase() === name.toLowerCase();
      return chip(name, on, () => onCuisine(on ? "" : name));
    })}
  </div>;
}

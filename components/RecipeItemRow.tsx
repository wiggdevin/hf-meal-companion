"use client";

import Stepper from "@/components/Stepper";
import type { RecipeItemInput } from "@/lib/recipes/nutrients";

export default function RecipeItemRow({ item, name, onGrams, onRemove }: {
  item: RecipeItemInput; name: string; onGrams: (grams: number) => void; onRemove: () => void;
}) {
  return (
    <div className="shell"><div className="surface flex flex-col gap-2 rounded-2xl" style={{ padding: "12px 14px" }}>
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 flex-grow truncate text-caption font-normal">{name}</span>
        <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-graphite">×</button>
      </div>
      <Stepper label={`${name} grams`} value={item.grams} step={10} unit="g" onChange={(n) => onGrams(Math.max(0, n))} />
    </div></div>
  );
}

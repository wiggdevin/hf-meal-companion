"use client";

import { fmt } from "@/lib/log/catalog-card";
import { nutrientLabel, visibleNutrientCodes } from "@/lib/nutrients/codes";
import { energyTotal } from "@/lib/nutrients/energy";
import { formatAmount } from "@/lib/nutrients/format";
import { totalsFor } from "@/lib/nutrients/totals";
import type { Snapshot } from "@/lib/nutrients/snapshot";
import type { LoggedFood } from "@/lib/types";

const sourceLine = (s: string) => s.startsWith("fdc") ? "Source: USDA FoodData Central" : s === "off" ? "Source: Open Food Facts" : s === "user" ? "Entered by you" : null;

export default function NutrientBreakdown({ entry }: { entry: LoggedFood }) {
  const measured = (entry.items ?? []).filter((i) => Object.keys(i.snapshot ?? {}).length > 0) as { snapshot: Snapshot }[];
  const totals = totalsFor(measured);
  if (totals.size === 0) return null;
  const energy = energyTotal(measured.map((i) => i.snapshot));
  const rows = visibleNutrientCodes([...totals.keys()]).map((code) => {
    const row = totals.get(code)!;
    return code === "energy_kcal" || code === "energy_kcal_calc" ? { ...row, amount: energy.kcal ?? 0, itemsWithValue: energy.itemsWithValue } : row;
  });
  const anyValue = Object.values(measured[0].snapshot)[0];
  if (!anyValue) return null;
  const source = sourceLine(anyValue.source);

  return (
    <section className="surface rounded-[16px] p-4" aria-label={`Nutrients in ${entry.name}`}>
      <p className="pb-2 text-tiny font-normal text-muted">
        {entry.massUnknown ? `${fmt(entry.qty)} × ${entry.portionLabel}` : `${fmt(entry.grams)} g`}
        {` · ${measured.length} measured item${measured.length === 1 ? "" : "s"}${entry.massUnknown ? " · Partly measured" : ""}`}
      </p>
      <dl className="flex flex-col gap-1.5">
        {rows.map((t) => (
          <div key={t.code} className="flex items-baseline justify-between gap-3">
            <dt className="truncate text-caption font-normal text-graphite">{nutrientLabel(t.code)}</dt>
            <dd className="shrink-0 text-caption tabular-nums text-charcoal">{formatAmount(t.code, t.itemsWithValue === 0 ? null : t.amount, t.unit)}</dd>
          </div>
        ))}
      </dl>
      {source && <p className="mt-3 border-t border-hairline pt-2 text-tiny font-normal text-text-faint">{source}</p>}
    </section>
  );
}

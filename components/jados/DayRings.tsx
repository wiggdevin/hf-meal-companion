"use client";

import { useState } from "react";
import type { UiProgressNode } from "@/lib/coach/ui-blocks";

const names = { kcal: "Calories", protein: "Protein", carbs: "Carbs", fat: "Fat" };
const fmt = (n: number) => n.toLocaleString("en-US", { maximumSignificantDigits: 6 });

/** The circle saturates at the goal. The label and quantities still show an overage. */
export default function DayRings({ items, share = false }: UiProgressNode & { share?: boolean }) {
  const [index, select] = useState(0);
  const active = items[index] ? index : 0;
  const rows = items.map(({ nutrient, value, target }) => ({
    nutrient, name: names[nutrient], unit: nutrient === "kcal" ? "kcal" : "g",
    value: fmt(value), target: fmt(target), percent: Math.round(value / target * 100),
  }));
  const selected = rows[active];
  if (!selected) return null;
  return <div data-ui-progress="true" className="gen-progress">
    <div className="gen-dial" aria-hidden="true">
      <svg viewBox="0 0 120 120" fill="none">
        {rows.map(({ nutrient, percent }, i) => <g key={i} data-nutrient={nutrient}
          stroke="currentColor" strokeWidth={active === i ? 7 : 5} transform="rotate(-90 60 60)">
          <circle cx="60" cy="60" r={55 - i * 8} opacity=".14" />
          {percent > 0 && <circle cx="60" cy="60" r={55 - i * 8} pathLength="100"
            strokeLinecap="round" strokeDasharray={`${Math.min(100, percent)} 100`} />}
        </g>)}
      </svg>
      <strong>{selected.percent > 999 ? "999+" : selected.percent}%</strong>
    </div>
    <div className="gen-goals">
      {rows.map(({ nutrient, name, value, target, unit, percent }, i) => <div key={i} data-nutrient={nutrient}>
        <button type="button" aria-label={`${name}, ${value} of ${target} ${unit}, ${percent}%`} aria-pressed={active === i} onClick={() => select(i)}>
          <b>{name}</b><span>{value} / {target} {unit}</span>
        </button>
        <div role={share ? "meter" : "progressbar"}
          aria-label={share ? `${name}: ${value} of ${target}${unit === "g" ? " grams" : ""}` : name} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.min(100, percent)} aria-valuetext={`${value} of ${target} ${unit === "g" ? "grams" : "kcal"}`} />
      </div>)}
    </div>
  </div>;
}

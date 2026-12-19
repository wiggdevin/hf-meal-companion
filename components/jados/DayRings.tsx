"use client";

import { useState } from "react";
import type { UiProgressNode } from "@/lib/coach/ui-blocks";

const NAMES = { kcal: "Calories", protein: "Protein", carbs: "Carbs", fat: "Fat" };
const fmt = (n: number) => n.toLocaleString("en-US", { maximumSignificantDigits: 6 });

export default function DayRings({ items }: UiProgressNode) {
  const [index, select] = useState(0);
  const rows = items.map(({ nutrient, value, target }) => ({
    nutrient, name: NAMES[nutrient], unit: nutrient === "kcal" ? "kcal" : "g",
    value: fmt(value), target: fmt(target), percent: Math.round(value / target * 100),
  }));
  const active = rows[index] ? index : 0, selected = rows[active];
  if (!selected) return null;
  return <div data-ui-progress="true" className="gen-progress">
    <div className="gen-dial" aria-hidden="true">
      <svg viewBox="0 0 120 120" fill="none">{rows.map(({ nutrient, percent }, i) =>
        <g key={i} data-nutrient={nutrient} stroke="currentColor" strokeWidth={active === i ? 7 : 5} transform="rotate(-90 60 60)">
          <circle cx="60" cy="60" r={55 - i * 8} opacity=".14" />
          {percent > 0 && <circle cx="60" cy="60" r={55 - i * 8} pathLength="100" strokeLinecap="round"
            strokeDasharray={`${Math.min(100, percent)} 100`} />}
        </g>)}</svg>
      <strong>{selected.percent > 999 ? "999+" : selected.percent}%</strong>
    </div>
    <div className="gen-goals">{rows.map(({ nutrient, name, value, target, unit, percent }, i) =>
      <div key={i} data-nutrient={nutrient}>
        <button type="button" aria-pressed={active === i} onClick={() => select(i)}
          aria-label={`${name} ${value} / ${target} ${unit} ${percent}%`}>
          <b>{name}</b><span>{value} / {target} {unit}</span></button>
      </div>)}</div>
  </div>;
}

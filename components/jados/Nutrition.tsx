"use client";

import { useState } from "react";
import { inPhone, tapFeedback } from "./phone-motion";
import { loggedRange, macroShares, type Range } from "@/lib/today/jados";
import { formatWater } from "@/lib/water-units";
import type { WaterRead } from "@/lib/water-client";
import type { ResolvedDay, Store } from "@/lib/types";
import type { TodayLive } from "@/lib/today/resolve-inputs";

export function MacroRing({ shares, label, kcal }: { shares: number[]; label: string; kcal: string }) {
  return <div className="macroRing">
    <svg role="img" viewBox="0 0 210 210" fill="none" aria-label={shares.length
      ? `Protein ${shares[0]}%, carbs ${shares[1]}%, fat ${shares[2]}%` : "No macros logged"}>
      {!shares.length && <circle className="empty-arc" cx="105" cy="105" r="82" strokeWidth="17" />}
      {shares.map((pct, i) => {
        const start = shares.slice(0, i).reduce((sum, n) => sum + n, 0);
        const angle = ((start + pct / 2) * 3.6 - 90) * Math.PI / 180;
        return pct > 0 && <g key={i}>
          <circle cx="105" cy="105" r="82" strokeWidth="17" strokeLinecap="round" pathLength="100"
            transform={`rotate(${-90 + start * 3.6 + 7.2} 105 105)`} strokeDasharray={`${Math.max(.01, pct - 4)} 100`} />
          <g transform={`translate(${105 + 92 * Math.cos(angle)},${105 + 92 * Math.sin(angle)})`}>
            <rect x="-22" y="-12" width="44" height="24" rx="11" />
            <text x="0" y="5" textAnchor="middle" fontSize="16" fontWeight="700">{pct}%</text>
          </g>
        </g>;
      })}
    </svg>
    <small>{label}</small><b key={kcal}>{kcal}</b>
  </div>;
}

export default function Nutrition({ day, store, live, water, onWater }: {
  day: ResolvedDay; store: Store; live: TodayLive; water?: WaterRead; onWater: () => void;
}) {
  const [range, setRange] = useState<Range>("Day");
  const { count, partial, macros } = loggedRange(range, day, store, live);
  const amount = (n: number) => count ? (partial ? "≥" : "") + Math.round(n).toLocaleString("en-US") : "—";
  return <div className="nutrition light">
    <div className="macros" aria-live="polite">
      <MacroRing key={inPhone() ? "live" : range} shares={macroShares(macros)} label={range === "Day" ? "Kcal logged" : "Avg kcal"} kcal={amount(macros.kcal)} />
      <div className="tiles">
        {(["protein", "carbs", "fat"] as const).map((key, i) => <div key={key}>
          <small>{["Protein", "Carbs", "Fat"][i]}</small><b>{amount(macros[key])}{count ? " g" : ""}</b>
        </div>)}
        <div><button type="button" onClick={onWater} aria-label="Open water controls">
          <small>{range === "Day" ? "Water" : "Day water"}</small><b>{water ? formatWater(water.cups, water.unit) : "—"}</b>
        </button></div>
      </div>
    </div>
    <div className="range" role="group" aria-label="Nutrition range">{(["Day", "Week", "Month"] as const).map((value) =>
      <button key={value} type="button" aria-pressed={value === range} className={value === range ? "selected" : ""}
        onClick={() => { if (range !== value) tapFeedback("select"); setRange(value); }}>{value}</button>)}</div>
    {range !== "Day" && <p className="period-note">Average of {count} logged {count === 1 ? "day" : "days"} in the last {range === "Week" ? 7 : 30} days.</p>}
  </div>;
}

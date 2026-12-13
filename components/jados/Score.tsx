"use client";

import { useEffect, useState } from "react";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { fetchWorkouts } from "@/lib/health/workouts-client";
import { summarizeWorkouts } from "@/lib/health/workouts";
import type { DailyHealthRow } from "@/lib/health/contract";
import { Icon } from "./Kit";

export function useTraining(date: string, enabled: boolean) {
  const [result, setResult] = useState<{ date: string; minutes: number }>();
  useEffect(() => {
    const owner = currentAccountOrNull();
    if (!owner || !enabled) return;
    let live = true;
    void fetchWorkouts(owner, date, date).then(({ value }) => {
      if (live && isCurrent(owner) && value) setResult({ date, minutes: summarizeWorkouts(value).minutes });
    }).catch(() => { /* Keep an unavailable reading blank. */ });
    return () => { live = false; };
  }, [date, enabled]);
  return enabled && result?.date === date ? result.minutes : undefined;
}

export default function Score({ row, minutes, protein, partial, onOpen }: {
  row: DailyHealthRow | null; minutes?: number; protein: number; partial: boolean; onOpen?: () => void;
}) {
  const sleep = row?.sleep_minutes;
  const stats = [
    ["moon", "Sleep", sleep == null ? "—" : `${Math.floor(sleep / 60)}h ${Math.round(sleep % 60)}m`],
    ["weight", "Training", minutes == null ? "—" : `${minutes} min`],
    ["walk", "Steps", row?.steps?.toLocaleString("en-US") ?? "—"],
    ["foods", "Protein", `${partial ? "≥" : ""}${Math.round(protein)} g`],
  ];
  const measured = stats.filter(([, , value]) => value !== "—").length;
  return <div className="score">
    <div className="scoreSide">
      <small>Daily score</small>
      {onOpen ? <button type="button" className="scoreNo" onClick={onOpen} aria-label="Open daily readiness and activity">
        {row?.readiness_score ?? "—"}
      </button> : <span className="scoreNo">{row?.readiness_score ?? "—"}</span>}
      <div className="gridDots" aria-hidden="true">
        {Array.from({ length: 88 }, (_, i) => <i key={i} className={i >= 77 && i < 77 + measured ? "lit" : ""} />)}
      </div>
    </div>
    <div className="stats">{stats.map(([ic, label, amount]) => <div key={ic}>
      <span><Icon name={ic} size={16} /></span><small>{label}</small><b>{amount}</b>
    </div>)}</div>
  </div>;
}

"use client";

import { useEffect, useState } from "react";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { fetchWorkouts } from "@/lib/health/workouts-client";
import { summarizeWorkouts, type Workout } from "@/lib/health/workouts";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { DailyHealthRow } from "@/lib/health/contract";
import { Icon } from "./Kit";

/** The workout log of a date, and its minutes. */
export function useTraining(date: string, enabled: boolean) {
  const [result, setResult] = useState<{ date: string; minutes: number; workouts: readonly Workout[] }>();
  useEffect(() => {
    const owner = currentAccountOrNull();
    if (!owner || !enabled) return;
    let live = true, asked = 0, shown = 0; // The newest live answer stands; a stored copy fills in only until one comes.
    const read = () => {
      const mine = ++asked;
      void fetchWorkouts(owner, date, date).then(({ value, offline }) => {
        if (live && (offline ? !shown : mine > shown) && isCurrent(owner) && value) { if (!offline) shown = mine; setResult({ date, minutes: summarizeWorkouts(value).minutes, workouts: value }); }
      }).catch(() => {});
    };
    read(); const events = [SYNCED_EVENT, BODY_CHANGED_EVENT]; events.forEach((n) => window.addEventListener(n, read));
    return () => { live = false; events.forEach((n) => window.removeEventListener(n, read)); };
  }, [date, enabled]);
  return enabled && result?.date === date ? result : undefined;
}

export default function Score({ row, sleep, minutes, protein, partial, onOpen }: {
  row: DailyHealthRow | null; sleep: number | null; minutes?: number; protein: number; partial: boolean; onOpen?: () => void;
}) {
  const score = row?.readiness_score ?? "—";
  if (!onOpen && score==="—" && sleep===null && !minutes && row?.steps==null) {
    return <div className="score" hidden />;
  }
  const stats = [
    ["moon", "Sleep", sleep === null ? "—" : `${Math.floor(sleep / 60)}h ${Math.round(sleep % 60)}m`],
    ["weight", "Training", minutes == null ? "—" : `${minutes} min`],
    ["walk", "Steps", row?.steps?.toLocaleString("en-US") ?? "—"],
    ["foods", "Protein", `${partial ? "≥" : ""}${Math.round(protein)} g`],
  ];
  const measured = stats.filter(([, , value]) => value !== "—").length;
  return <div className="score"><div className="scoreSide"><small>Daily score</small>
    {onOpen ? <button type="button" className="scoreNo" onClick={onOpen} aria-label="Open daily readiness and activity">{score}</button>
      : <span className="scoreNo">{score}</span>}
    <div className="gridDots" aria-hidden="true">
      {Array.from({ length: 88 }, (_, i) => <i key={i} className={i >= 77 && i < 77 + measured ? "lit" : ""} />)}</div></div>
    <div className="stats">{stats.map(([ic, label, amount]) => <div key={ic}>
      <span><Icon name={ic} size={16} /></span><small>{label}</small><b>{amount}</b></div>)}</div></div>;
}

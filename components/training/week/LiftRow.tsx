"use client";
import { useId, useState, type ReactNode } from "react";
import { DisclosureChevron, DisclosurePanel } from "@/components/ui/Disclosure";
import { movementGuideFor } from "@/lib/training/movement-guide";
import type { Move, WeekLift } from "@/lib/training/week-calendar";
import { CuesList, MovementArt } from "../ui";
import { moveName } from "./WeekView";

const figure = (x: Pick<Move, "load" | "unit">) => x.load === null ? "–" : `${x.load} ${x.unit}`;
/** One exercise of a day with its weight. Opened, it goes through the weeks of the program: every set lifted against its plan, and what comes.
 *  While the workout is being changed it holds `children` instead. */
export default function LiftRow({ move, path, date, today, children }: { move: Move; path: readonly WeekLift[]; date: string; today: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false), id = useId(), info = movementGuideFor(move.exercise), now = path.find((x) => x.date === date);
  const reps = !now?.did ? now?.ask : now.did === now.reps.join(", ") ? `${now.did} reps` : now.did, sides = info.side === "each" && now?.goal ? ", each side" : "";
  return <li className="lift-row">
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <MovementArt exercise={move.exercise} decorative />
      <span className="flex min-w-0 flex-1 flex-col"><b>{moveName(move.exercise)}</b>
        {reps && <span className="text-caption text-muted">{reps}{sides}{now?.step && <> <em>{now.step}</em></>}</span>}</span>
      {move.load !== null && <span className="lift-load numeral">{move.load}<small>{move.unit}</small></span>}
      <DisclosureChevron open={open} size={16} /></button>
    <DisclosurePanel id={id} open={open} keepMounted={false} className="flex flex-col gap-4 pb-5 pt-1">{children ?? <>
      {path.length > 0 && <ol className="lift-weeks" aria-label={`${move.exercise}, week by week`}>{path.map((x) => <li key={x.week} data-on={x.date === date || undefined}>
        <small>{x.date === today ? "Today" : `Week ${x.week}`}</small>
        {x.goal && <span className="lift-sets" aria-hidden="true">{Array.from({ length: Math.max(x.goal.sets, x.reps.length) }, (_, n) =>
          <i key={n}><i style={{ height: `${Math.min(100, ((x.reps[n] ?? 0) / x.goal!.reps) * 100)}%` }} /></i>)}</span>}
        <b>{figure(x)}</b><span>{x.state === "missed" ? "Missed" : x.did ?? "–"}</span>
        <span className="whitespace-nowrap text-tiny text-muted">{`Plan ${x.plan}`}</span></li>)}</ol>}
      <CuesList cues={info.cues} /></>}</DisclosurePanel></li>;
}

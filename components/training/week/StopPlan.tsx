"use client";
import { useRef, useState } from "react";
import Notice from "@/components/ui/Notice";
import type { AccountHandle } from "@/lib/device/account";
import type { Plans } from "@/lib/training/plan-slots";
import { stopPlan, type PlanKind, type StopUndo } from "@/lib/training/stop-plan";
import AskFirst from "../AskFirst";
import { AlertLine, useFocusOnStep } from "../ui";

const SPORTS = { run: { name: "your running plan", days: "runs" }, ride: { name: "your cycling plan", days: "rides" } } as const;
/** Where a plan of any kind is stopped. It stays in its place when the plan goes, and then has the way back. */
export default function StopPlan({ h, plan, name, onStopped }: { h: AccountHandle; plan: PlanKind; /** Null: there is nothing to stop. */ name: string | null; onStopped?: () => void }) {
  const [gone, setGone] = useState<{ name: string; undo: StopUndo; full?: true } | null>(null), [failed, setFailed] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  if (gone && name !== null) setGone(null);
  useFocusOnStep(gone !== null, () => place.current);
  if (name === null && !gone) return null;
  const stop = () => { const undo = stopPlan(h, plan); setFailed(!undo); if (undo) { setGone({ name: name!, undo }); onStopped?.(); } };
  return <div ref={place} tabIndex={-1} className="flex flex-col gap-2 outline-none">
    {name === null ? <Notice tone={gone!.full ? "attention" : "success"} title={`${gone!.name[0].toUpperCase()}${gone!.name.slice(1)} is stopped`} onDismiss={() => setGone(null)}
      action={{ label: "Undo", onClick: () => { if (!gone!.undo()) setGone({ ...gone!, full: true }); } }}>
      {gone!.full ? "It could not be brought back. Your training week has changed since, or this phone is full." : undefined}</Notice>
      : <AskFirst label={plan === "program" ? "Stop this program" : `Stop ${name}`} title={`Stop ${name}?`} confirmLabel={plan === "program" ? "Stop program" : "Stop plan"} onConfirm={stop}>
        {plan === "program" ? "Its planned workouts go from Train and Today, and from your other phones the next time they connect. What you did stays in your history and records. Saved routines stay too."
          : `Its planned ${SPORTS[plan].days} go from Train and Today. What you did stays in your history and records.`}</AskFirst>}
    {failed && <AlertLine text="This phone could not change your plan. Nothing was stopped." />}</div>;
}
export const sportPlanName = (sport: keyof typeof SPORTS): string => SPORTS[sport].name;
/** Under the week on Train: one for each plan that still has days to come. */
export const StopPlans = ({ h, c, program, onStopped }: { h: AccountHandle; c: Pick<Plans, "runs" | "today">; /** The name of the one that runs. */ program: string | null; onStopped: () => void }) => <>
  <StopPlan h={h} plan="program" name={program} onStopped={onStopped} />
  {(["run", "ride"] as const).map((sport) => <StopPlan key={sport} h={h} plan={sport} name={c.runs.some((r) => r.sport === sport && r.date >= c.today) ? sportPlanName(sport) : null} />)}</>;

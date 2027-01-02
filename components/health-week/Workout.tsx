"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import Button, { buttonClasses } from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { Snapshot } from "@/lib/health-week/schema";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { effortOn } from "@/lib/health-week/temporary";
import type { TravelEquipment } from "@/lib/health-week/travel-context";
import { workoutCalendar } from "@/lib/health-week/workout-edits";
import { cardioPlan } from "@/lib/training/cardio-plan";
import { dayHeading, shiftCalendarDay } from "@/lib/today/calendar";
import { weekSteps } from "@/lib/training/week-plan";
import { weekAdvice } from "@/lib/training/imported-guide";
import { setPlan, type Recovery, type WorkoutDay, type WorkoutMode } from "@/lib/training/set-plan";
import { finishedSessions, type Trained } from "@/lib/training/trained";

export type History = Trained[] | "offline" | null;
type Props = { days: WorkoutDay[]; start: string; today: string; recovery: Recovery; history: History; mode?: WorkoutMode; program?:ProgramDoc|null; temporary?:Snapshot["temporary"]; workoutEdits?:Snapshot["workoutEdits"]; travelEquipment?:TravelEquipment };

// The account-keyed reader owns this so private answers and set cards use the same sessions.
export function useHistory(h: AccountHandle, today: string) {
  const [history, setHistory] = useState<{ date: string; rows: History } | null>(null);
  useEffect(() => {
    let pass = 0;
    const publish = (rows: History) => setHistory({ date: today, rows });
    async function read() {
      const mine = ++pass;
      try {
        const { recentTrainingSessions, localTrainingSessions } = await import("@/lib/training/sessions-client");
        const [remote, here] = await Promise.all([recentTrainingSessions(h), localTrainingSessions(h)]);
        if (mine === pass && isCurrent(h)) publish(here.some((s) => s.sync !== "synced") ? "offline" : finishedSessions(here, remote));
      } catch {
        if (mine === pass && isCurrent(h)) publish("offline");
      }
    }
    void read();
    window.addEventListener(SYNCED_EVENT, read);
    window.addEventListener("online", read);
    return () => { pass++; window.removeEventListener(SYNCED_EVENT, read); window.removeEventListener("online", read); };
  }, [h, today]);
  return history?.date === today ? history.rows : null;
}

export default function Workout({ days, start:base, today, recovery, history, mode = "usual", program,temporary,workoutEdits,travelEquipment = "bodyweight" }: Props) {
  const {on,start}=workoutCalendar({days,start:base,temporary,workoutEdits},program,travelEquipment);
  const offset = Math.round((Date.parse(today) - Date.parse(start)) / 86_400_000);
  const [week, select] = useState(() => Math.min(4, Math.max(1, Math.floor(offset / 7) + 1)));
  const steps = program ? weekSteps(program) : weekAdvice;
  const advice = steps[week - 1], first = shiftCalendarDay(start, (week - 1) * 7);
  const current = offset >= 0 && Math.floor(offset / 7) === week - 1;
  const reduced = mode !== "usual" || recovery !== "normal";
  return <section aria-label="Four-week routine" className="flex flex-col gap-3">
    <div role="group" aria-label="Training week" className="grid grid-cols-4 gap-1">
      {steps.map((_, i) => <Button key={i} variant={week === i + 1 ? "primary" : "secondary"} aria-pressed={week === i + 1}
        onClick={() => select(i + 1)}>{`Wk ${i + 1}`}</Button>)}
    </div>
    {(!current || !reduced) && <div aria-live="polite"><strong>{advice.title}</strong><p className="m-0 text-caption text-graphite">{advice.detail}</p></div>}
    {offset >= 28 && <p className="m-0 text-caption">Four weeks complete. Review your last sessions before starting again.</p>}
    {history === "offline" && <p role="status">Sync your sessions to see weight suggestions.</p>}
    {Array.from({ length: 7 }, (_, i) => {
      const date = shiftCalendarDay(first, i), day = on(date);
      const { title, short } = dayHeading(date, today), now = date === today;
      const effort=now?mode:effortOn({temporary},date)??"usual";
      if (effort === "rest") return <div key={date} className="border-t border-hairline py-3">
        <strong>{now?"Today":short} · Rest</strong><p className="m-0 text-caption">No workout targets for this date.</p>
      </div>;
      if (!day) return null;
      const shortDay = now && mode === "short" && day.kind === "lift";
      const cardio=day.kind==="cardio"?cardioPlan(day.minutes,now?recovery:"normal",effort):null;
      const minutes=cardio?.minutes??day.minutes;
      return <Disclosure key={date} variant="row" divider defaultOpen={now} keepMounted={false}
        title={`${now ? title : short} · ${day.name}`} aside={shortDay ? "Short session" : minutes > 0 ? `${minutes} min` : undefined}>
        {day.note && !cardio && !(now && (mode === "short" || mode === "easy" || recovery === "ease")) && <p className="mt-0 text-caption text-graphite">{day.note}</p>}
        {cardio && <p>{cardio.intensity}</p>}
        {day.kind === "lift" && <p className="text-caption">Warm up first. Rest about two minutes between sets. Leave two good reps in reserve.</p>}
        {day.exercises.map((goal, index) => {
          const { count, reps, load, reason } = setPlan(goal, week, date, today, recovery, Array.isArray(history) ? history : [], effort);
          const range = goal.low === goal.high ? goal.low : `${goal.low}–${goal.high}`;
          return <div key={index} className="mb-3 break-words">
            <strong>{goal.name}</strong>
            <ol className="m-0 list-none p-0 text-caption tabular-nums">
              {Array.from({ length: count }, (_, n) => <li key={n} className="flex flex-wrap justify-between gap-1">
                <span>Set {n + 1}</span><span>{load && `${load} · `}{reps[n] ?? range} {goal.unit}</span>
              </li>)}
            </ol>
            {reason && Array.isArray(history) && <p className="m-0 text-caption text-muted">{reason}</p>}
          </div>;
        })}
      </Disclosure>;
    })}
    <Link href="/train" className={buttonClasses({ block: true })}>Open Train</Link>
  </section>;
}

"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import type { AccountHandle } from "@/lib/device/account";
import { savePlanDay } from "@/lib/plan-day-client";
import { dayHasPartialNutrition } from "@/lib/resolve";
import { resolveTargets } from "@/lib/targets";
import { daySentence, easeOff, finishedOn, foodLeft, foodMoved, restDayFood, SHORT_NIGHT_MIN, sleepText, todaysWorkout, workoutAfter,
  workoutOn } from "@/lib/training/day-brief";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { TrainingView } from "./store";
import { AlertLine } from "./ui";
import { hasTargets, useDayNow, useFoodToday, useRecovery, type DayNow } from "./useFoodToday";

type Props = { h: AccountHandle; view: TrainingView; program: ProgramDoc | null; planned: string | null };

/** Food, training and sleep of today in one card: what to do next, and whether the food fits the session. */
export default function YourDay(props: Props) {
  const { day, again } = useDayNow();
  return hasTargets(day) ? <Card {...props} now={day} again={again} /> : null;
}
const Part = ({ label, value, note, state }: { label: string; value: ReactNode; note: string | null; state: "done" | "next" | "quiet" }) =>
  <li className="day-part" data-state={state}><span className="train-mono-overline">{label}</span>
    <strong>{value}</strong>{note && <span>{note}</span>}</li>;

function Card({ h, view, program, planned, now, again }: Props & { now: DayNow; again: () => void }) {
  const { today, store, minutes } = now;
  const [save, setSave] = useState<"saving" | "failed" | null>(null);
  const workout = todaysWorkout(workoutOn(program, planned, today), finishedOn(today, view.sessions ?? [], view.recent));
  const override = store.days[today]?.dayTypeOverride;
  const food = useFoodToday(h, now);
  const sent = view.sessions?.filter((s) => s.sync === "synced" && workout.done.some((d) => d.id === s.session.id)).length ?? 0;
  const { settled, sleep, dynamic } = useRecovery(h, today, `${sent}|${workout.done.length}|${override ?? ""}`);
  if (!food?.day.targets) return <section aria-label="Your day" className="day-card" aria-busy="true">
    <p className="train-mono-overline m-0">Your day</p><p className="day-words m-0">Checking your plan</p></section>;
  const { day, next } = food;
  const left = foodLeft(food.day.targets, day.consumed, dayHasPartialNutrition(day));
  const ease = easeOff({ workout, sleep, dynamic });
  const moved = foodMoved(dynamic);
  const swap = settled ? restDayFood({ workout, dayType: day.dayType, override, dynamic,
    training: resolveTargets("training-10", store.settings, today)?.macros ?? null,
    rest: resolveTargets("rest", store.settings, today)?.macros ?? null }) : null;
  const trained = workout.done.reduce((sum, d) => sum + d.minutes, 0);
  const plan = workout.planned;
  const fuelUp = async () => {
    setSave("saving");
    try { await savePlanDay(today, { dayTypeOverride: "training-10" }, { account: h }); setSave(null); again(); }
    catch { setSave("failed"); }
  };
  return <section aria-label="Your day" className="day-card">
    <p className="train-mono-overline m-0">Your day</p>
    <h2 className="day-words m-0">{daySentence({ workout, meal: next, minutes, after: workoutAfter(program, today) })}</h2>
    <ul className="day-strip">
      <Part label="Fuel" value={left.kcal} note={left.protein} state={workout.met && next ? "next" : "quiet"} />
      <Part label="Train" value={plan && !workout.met ? plan.name : workout.done.length > 0 ? "Done" : "Rest day"}
        note={workout.done.length > 0 ? `${trained} min trained` : plan?.minutes ? `About ${plan.minutes} min` : null}
        state={plan && !workout.met ? "next" : workout.met ? "done" : "quiet"} />
      <Part label="Sleep" value={sleep === null ? (settled ? "No reading" : "Checking") : sleepText(sleep)}
        note={sleep === null ? null : sleep < SHORT_NIGHT_MIN ? "Short night" : "Last night"} state="quiet" />
    </ul>
    {ease && <p className="day-note m-0">{ease}</p>}
    {moved && <p className="day-note m-0">{moved}</p>}
    {swap && <div className="day-swap">
      <p className="m-0">{`Your food is set for a rest day. A training day moves it from ${swap.from.toLocaleString("en-US")} to ${swap.to.toLocaleString("en-US")} kcal.`}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="secondary" disabled={save === "saving"} onClick={() => { void fuelUp(); }}>Fuel today as a training day</Button>
        <Link href="/settings#goals" className="inline-flex min-h-11 items-center underline">Set training days</Link></div>
      {save === "failed" && <AlertLine text="Couldn't save. Try again." />}</div>}
  </section>;
}

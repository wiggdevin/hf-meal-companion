"use client";
import Link from "next/link";
import { useMemo, useSyncExternalStore } from "react";
import { workoutOn } from "@/lib/training/day-brief";
import { parseProgramDoc, storedActiveProgram, subscribeActiveProgram } from "@/lib/training/program-client";
import { parseSchedule, plannedOn, storedSchedule, subscribeSchedule } from "@/lib/training/schedule";

/** Today's planned session, one tap from the food it belongs with. The minutes are all of today's training, of whatever kind. Nothing planned shows nothing. */
export default function TrainRow({ date, minutes }: { date: string; minutes?: number }) {
  const program = useSyncExternalStore(subscribeActiveProgram, storedActiveProgram, () => null);
  const schedule = useSyncExternalStore(subscribeSchedule, storedSchedule, () => null);
  const workout = useMemo(() => workoutOn(parseProgramDoc(program), plannedOn(parseSchedule(schedule), date), date), [program, schedule, date]);
  if (!workout) return null;
  const amount = minutes ? `${minutes} min today` : workout.minutes ? `About ${workout.minutes} min` : "Open";
  return <Link href="/train" className="nextMeal trainRow"><div><span>Train</span><b>{workout.name}</b></div><span>{amount}</span><span aria-hidden="true">›</span></Link>;
}

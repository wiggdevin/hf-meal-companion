"use client";
import { useMemo, useSyncExternalStore } from "react";
import type { AccountHandle } from "@/lib/device/account";
import { localDateOf } from "@/lib/health/daily";
import type { Workout } from "@/lib/health/workouts";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { parseProgramDoc, storedActiveProgram, subscribeActiveProgram } from "@/lib/training/active-program";
import { storedEndurance, type EndurancePlan } from "@/lib/training/endurance-plan";
import { withLogged } from "@/lib/training/logged";
import { planSlots, runSlots, type Plans } from "@/lib/training/plan-slots";
import { parseSchedule, storedSchedule, subscribeSchedule } from "@/lib/training/schedule";
import { finishedSessions } from "@/lib/training/trained";
import type { TrainingView } from "./store";

/** What this phone holds, what the account has told of, and whether it has answered. With the workout log, and the first date it is all known from. */
export type Trainings = Pick<TrainingView, "sessions" | "recent" | "reached"> & { workouts?: readonly Workout[] | null; logFrom?: string | null };
/** Fewer rows than any server sends in one answer: then there are no older ones. */
const WHOLE_LIST = 20;
/** Everything that is planned and everything that was done, for any date. */
export function useCalendar(h: AccountHandle, { sessions, recent, reached, workouts, logFrom }: Trainings, today: string): Plans {
  const programRaw = useSyncExternalStore(subscribeActiveProgram, storedActiveProgram, () => null), scheduleRaw = useSyncExternalStore(subscribeSchedule, storedSchedule, () => null);
  const enduranceRaw = useSyncExternalStore(subscribeSchedule, () => storedEndurance(h), () => "[]");
  const program = useMemo(() => parseProgramDoc(programRaw), [programRaw]);
  return useMemo(() => {
    const endurance = JSON.parse(enduranceRaw) as EndurancePlan[], trained = withLogged(finishedSessions(sessions ?? [], recent), workouts ?? []);
    const oldest = recent.at(-1), listFrom = oldest && recent.length >= WHOLE_LIST ? shiftCalendarDay(localDateOf(oldest.startedAt, oldest.tz), 1) : "0000-01-01"; // The list may end in the middle of a day.
    const knownFrom = !reached || !logFrom ? null : listFrom > logFrom ? listFrom : logFrom, slots = program ? planSlots(program, trained) : [];
    return { today, program, slots, schedule: parseSchedule(scheduleRaw), endurance, runs: runSlots(endurance, trained, slots), trained, knownFrom };
  }, [sessions, recent, reached, workouts, logFrom, today, program, scheduleRaw, enduranceRaw]);
}

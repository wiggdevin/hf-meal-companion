"use client";
import { useMemo, useSyncExternalStore } from "react";
import type { AccountHandle } from "@/lib/device/account";
import { localDateOf } from "@/lib/health/daily";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { parseProgramDoc, storedActiveProgram, subscribeActiveProgram } from "@/lib/training/active-program";
import { storedEndurance, type EndurancePlan } from "@/lib/training/endurance-plan";
import { planSlots, runSlots, type Plans } from "@/lib/training/plan-slots";
import { parseSchedule, storedSchedule, subscribeSchedule } from "@/lib/training/schedule";
import { finishedSessions } from "@/lib/training/trained";
import type { TrainingView } from "./store";

/** What this phone holds, what the account has told of, and whether it has answered. */
export type Trainings = Pick<TrainingView, "sessions" | "recent" | "reached">;
/** Fewer rows than any server sends in one answer: then there are no older ones. */
const WHOLE_LIST = 20;
/** Everything that is planned and everything that was done, for any date. */
export function useCalendar(h: AccountHandle, { sessions, recent, reached }: Trainings, today: string): Plans {
  const programRaw = useSyncExternalStore(subscribeActiveProgram, storedActiveProgram, () => null), scheduleRaw = useSyncExternalStore(subscribeSchedule, storedSchedule, () => null);
  const enduranceRaw = useSyncExternalStore(subscribeSchedule, () => storedEndurance(h), () => "[]");
  return useMemo(() => {
    const program = parseProgramDoc(programRaw), endurance = JSON.parse(enduranceRaw) as EndurancePlan[], trained = finishedSessions(sessions ?? [], recent);
    const oldest = recent.at(-1), knownFrom = !reached ? null
      : oldest && recent.length >= WHOLE_LIST ? shiftCalendarDay(localDateOf(oldest.startedAt, oldest.tz), 1) : "0000-01-01"; // The list may end in the middle of a day.
    return { today, program, slots: program ? planSlots(program, trained) : [], schedule: parseSchedule(scheduleRaw), endurance, runs: runSlots(endurance, trained),
      trained, knownFrom };
  }, [sessions, recent, reached, today, programRaw, scheduleRaw, enduranceRaw]);
}

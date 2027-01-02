// The day of the program that a lift is. A lift knows it only by its title.
import type { AccountHandle } from "@/lib/device/account";
import { localDateOf } from "@/lib/health/daily";
import { activeProgramProgress, readActiveProgram, routineNameForDay } from "@/lib/training/active-program";
import { readPlanDate } from "@/lib/training/device-prefs";
import type { DayGuide } from "@/lib/training/program-library";
import type { TrainingSession } from "@/lib/training/schema";
import { dayInWeek } from "@/lib/training/week-plan";

/** `week` is what the week that the lift counts for asks for, `base` what the day asks for over the whole program. */
export function guideOf(h: AccountHandle, session: TrainingSession, planDate: string | null = null): { week: DayGuide; base: DayGuide } | null {
  const title = session.details.title?.trim(), prog = title ? readActiveProgram(h) : null;
  const day = prog?.days.find((d) => d.name === title || routineNameForDay(prog.name, d.name) === title);
  if (!prog || !day) return null;
  const { week } = activeProgramProgress(prog, readPlanDate(h, session.id) ?? planDate ?? localDateOf(session.startedAt, session.tz));
  return { week: dayInWeek(prog, day, week).guide, base: day.guide };
}

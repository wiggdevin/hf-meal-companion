// What each of a program's four weeks asks for. A day is stored once, with one guide; its weeks are worked out here, so a program that a phone
// already holds has them too. Weeks 1 and 2 take the lower and the upper half of the rep range, and weeks 3 and 4 do that again with more
// weight. `progressionHint` offers that next weight, by the same rule: the top of the range has to be reached first.
import { activeProgramProgress, programDayOn } from "@/lib/training/active-program";
import { importedGuide, isRoutineProgram, weekAdvice } from "@/lib/training/imported-guide";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";
import type { DayGuide } from "@/lib/training/program-library";
import { repRange } from "@/lib/training/progression";
import type { Equipment } from "@/lib/training/strength-program";

/** A run is one long interval. */
const STEADY_SECONDS = 600, LONGER_SECONDS = 5, LONGER_RUN_SECONDS = 300, SHORTEST_REST = 10;
const isSteady = (g: DayGuide) => g.mode === "interval" && !g.holdOnly && g.workSeconds >= STEADY_SECONDS;

/** The guide of one day in one week. Without weights there is no heavier one, so the later weeks have one more set. */
export function weekGuide(guide: DayGuide, week: number, equipment: Equipment): DayGuide {
  const later = week > 2, second = week % 2 === 0;
  if (guide.mode === "lift") {
    const range = repRange(guide), mid = range && Math.round((range.low + range.high) / 2);
    return { ...guide, sets: guide.sets + (later && equipment === "bodyweight" ? 1 : 0),
      ...(range && mid !== null && range.high > range.low ? { reps: second ? `${mid}–${range.high}` : `${range.low}–${mid}` } : {}) };
  }
  if (guide.mode === "distance") return guide;
  if (guide.holdOnly) return { ...guide, workSeconds: guide.workSeconds + (week - 1) * LONGER_SECONDS };
  if (isSteady(guide)) return later ? { ...guide, workSeconds: guide.workSeconds + LONGER_RUN_SECONDS } : guide;
  return { ...guide, rounds: guide.rounds + (later ? 1 : 0), workSeconds: guide.workSeconds + (second ? LONGER_SECONDS : 0),
    restSeconds: second ? Math.max(Math.min(SHORTEST_REST, guide.restSeconds), guide.restSeconds - LONGER_SECONDS) : guide.restSeconds };
}

/** One set, with what comes around it. Only to say how much longer a workout with more sets takes. */
const SET_SECONDS = 40;
/** A day of the program as that week asks for it. A race plan says it for each date, and its lifts stay as they are. */
export function dayInWeek(doc: ProgramDoc, day: ProgramDayDoc, week: number): ProgramDayDoc {
  if (doc.race) return day;
  const custom = isRoutineProgram(doc) && importedGuide(day.guide, week);
  if (custom) return { ...day, guide: custom };
  const guide = weekGuide(day.guide, week, doc.equipment);
  if (guide.mode === "interval" && isSteady(guide)) return { ...day, guide, minutes: Math.round(guide.workSeconds / 60) };
  const more = guide.mode === "lift" && day.guide.mode === "lift" ? (guide.sets - day.guide.sets) * day.exercises.length * (guide.restSeconds + SET_SECONDS) : 0;
  return { ...day, guide, minutes: day.minutes && day.minutes + Math.round(more / 300) * 5 };
}
/** What the program asks for on that very date, or null. */
export function programDayInWeek(doc: ProgramDoc, date: string): ProgramDayDoc | null {
  const day = programDayOn(doc, date);
  return day && dayInWeek(doc, day, activeProgramProgress(doc, date).week);
}

export type WeekStep = { week: number; title: string; detail: string };
/** What is new for one day in one week. */
export const dayStep = (doc: ProgramDoc, day: ProgramDayDoc, week: number): string => words(dayInWeek(doc, day, week).guide, day.guide, week, doc.equipment, false, isRoutineProgram(doc)).title;
/** The program in four steps: what is new in each week, in a few words. */
export function weekSteps(doc: ProgramDoc): WeekStep[] {
  const lead = doc.days.find((d) => d.kind === "lift") ?? doc.days[0], runs = doc.days.some((d) => isSteady(d.guide));
  return Array.from({ length: doc.weeks }, (_, i) => {
    const week = i + 1, { guide } = dayInWeek(doc, lead, week);
    return { week, ...words(guide, lead.guide, week, doc.equipment, runs && !isSteady(lead.guide) && week === 3, isRoutineProgram(doc)) };
  });
}
function words(guide: DayGuide, base: DayGuide, week: number, equipment: Equipment, longerRuns: boolean, imported: boolean): Omit<WeekStep, "week"> {
  const at = <T,>(...each: [T, T, T, T]): T => each[week - 1] ?? each[3];
  if (guide.mode === "lift") {
    if (imported && guide.targets) return weekAdvice[week - 1] ?? weekAdvice[3];
    const range = repRange(base), more = range ? range.high - Math.round((range.low + range.high) / 2) : 0, none = equipment === "bodyweight";
    const again = more > 0 ? `${more} more ${more === 1 ? "rep" : "reps"}` : "Same again";
    const weight = none ? "" : at(", at an easy weight", ", at the same weight", ", check your last two lifts before adding weight", ", at a comfortable weight");
    return { title: at("Learn the moves", again, none ? "One more set" : "Review the load", again),
      detail: `${guide.sets} sets of ${guide.reps} reps${weight}.${longerRuns ? " Runs are 5 min longer." : ""}` };
  }
  if (guide.mode === "distance") return { title: "Its own distance", detail: "Each date says how far." };
  if (isSteady(guide)) return { title: at("Find your pace", "Same again", "5 min longer", "Same again"), detail: `${Math.round(guide.workSeconds / 60)} min, easy enough to talk.` };
  if (guide.holdOnly) return { title: week === 1 ? "Find your range" : `Hold ${LONGER_SECONDS} s longer`, detail: `${guide.rounds} rounds of ${guide.workSeconds} s holds.` };
  return { title: at("Find your pace", `${LONGER_SECONDS} s longer`, "One more round", `${LONGER_SECONDS} s longer`),
    detail: `${guide.rounds} rounds, ${guide.workSeconds} s on and ${guide.restSeconds} s off.` };
}

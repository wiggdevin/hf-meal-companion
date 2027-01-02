import { effortOn } from "@/lib/health-week/temporary";
import type { Snapshot } from "@/lib/health-week/schema";
import type { ActiveTargetProfile, Settings } from "@/lib/types";
import { shiftCalendarDay, weekdayIndex, WEEKDAYS } from "@/lib/today/calendar";
import { programDayOn, type parseProgramDoc } from "@/lib/training/active-program";
import { plannedOn, scheduleDates, type Schedule } from "@/lib/training/schedule";

type Program = ReturnType<typeof parseProgramDoc>;
type Routine = Pick<Snapshot, "days" | "adjustment" | "start" | "temporary">;
export type FoodDay = {
  workout: string | null;
  mode: "easy" | "short" | "rest" | null;
  expected: "training" | "rest" | null;
  trainingDays: number[] | null;
};

const covers = (start: string, date: string) => date >= start && date < shiftCalendarDay(start, 28);
const sundayBased = (index: number) => (index + 1) % 7;

/** Programs store Monday as 0. Nutrition revisions store Sunday as 0. Use the
 * recurring plan for a profile comparison and actual moves for the single day. */
export function foodDay(date: string, routine: Routine | null, doc: Program, schedule: Schedule | null): FoodDay {
  const days = routine && covers(routine.start, date) ? routine.days : [];
  const today = days.find(d => d.weekday === weekdayIndex(date));
  const mode = effortOn(routine,date);
  const program = doc && covers(doc.schedule.start, date) ? doc : null;
  const week = schedule && covers(schedule.start, date) ? schedule : null;
  const session = program ? programDayOn(program, date)?.name : plannedOn(week, date);
  // Routine cardio fills open dates. A moved session still owns its original weekday.
  const extra = program && today?.kind === "cardio" && !program.days.some(d => d.weekday === today.weekday) ? today.name : null;
  const workout = session ?? extra ?? (!program && !week && today && today.kind !== "rest" ? today.name : null);
  const active = program ? [...program.days.map(d => sundayBased(d.weekday)),
    ...days.filter(d => d.kind === "cardio").map(d => sundayBased(d.weekday))]
    : week ? scheduleDates(week).slice(0, week.count).map(d => sundayBased(weekdayIndex(d)))
    : days.length === 7 ? days.filter(d => d.kind !== "rest").map(d => sundayBased(d.weekday)) : null;
  return { workout, mode, expected: mode === "rest" ? "rest" : workout ? "training"
    : today?.kind === "rest" || week || program ? "rest" : null,
    trainingDays: active && [...new Set(active)].sort() };
}

const dayList = (days: readonly number[]) => WEEKDAYS.filter((_, i) => days.includes(sundayBased(i)))
  .map(d => d.slice(0, 3)).join(", ") || "None";
const words = (s: string) => s.replaceAll("_", " ");
type Line = { label: string; used: string; saved?: string };

/** Dated target inputs are evidence of what was used, never a source for a profile write.
 * A trend or weigh-in normally differs from a static profile weight. */
export function compareProfile(settings: Settings, profile: ActiveTargetProfile | null, trainingDays?: number[] | null) {
  const input = profile?.inputs;
  if (!input) return { lines: [], differences: [] };
  const lines: Line[] = [
    { label: "Goal", used: words(input.goal), saved: settings.goal ? words(settings.goal) : undefined },
    { label: "Activity", used: words(input.activity), saved: settings.activityLevel ? words(settings.activityLevel) : undefined },
    { label: "Profile training days", used: dayList(input.trainingWeekdays),
      saved: settings.trainingWeekdays ? dayList(settings.trainingWeekdays) : undefined },
    { label: "Weight (" + input.weightSource + ")", used: input.weightKg + " kg",
      saved: input.weightSource === "onboarding" && settings.weightKg != null ? settings.weightKg + " kg" : undefined },
    { label: "Goal rate", used: input.goalRateBpWeek / 100 + "% per week",
      saved: settings.goalRateBpWeek != null ? settings.goalRateBpWeek / 100 + "% per week" : undefined },
  ];
  if (trainingDays) lines.push({ label: "Workout days", used: dayList(input.trainingWeekdays), saved: dayList(trainingDays) });
  return { lines, differences: lines.filter(l => l.saved !== undefined && l.saved !== l.used) };
}

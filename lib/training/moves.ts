// One-time moves of planned workouts, saved inside the plan they belong to. Each says where the workout of `from` stands now. Pure.
import { shiftCalendarDay } from "@/lib/today/calendar";

const DATE = /^\d{4}-\d\d-\d\d$/;
export type WorkoutMove = { from: string; to: string };
/** More than a four-week plan holds. */
const MAX_MOVES = 28;

/** Moves that are damaged move nothing: the plan then stands as it was made. */
export function parseMoves(value: unknown): WorkoutMove[] {
  if (!Array.isArray(value) || value.length > MAX_MOVES) return [];
  const moves = value.filter((m): m is WorkoutMove => typeof m === "object" && m !== null && DATE.test(m.from) && DATE.test(m.to) && m.from !== m.to);
  const once = (dates: string[]) => new Set(dates).size === dates.length;
  return moves.length === value.length && once(moves.map((m) => m.from)) && once(moves.map((m) => m.to)) ? moves.map(({ from, to }) => ({ from, to })) : [];
}
/** The date whose workout stands on `date`: its own, one that was moved here, or none because its own was moved away. */
export const originOf = (moves: readonly WorkoutMove[] | undefined, date: string): string | null =>
  moves?.find((m) => m.to === date)?.from ?? (moves?.some((m) => m.from === date) ? null : date);

/** Where the workout of that date stands now. */
export const placeOf = (moves: readonly WorkoutMove[] | undefined, origin: string): string => moves?.find((m) => m.from === origin)?.to ?? origin;

/** Puts the workout that stands on `from` on `to`. When `to` holds one, the two change places. `holds`: was a workout planned for that date? */
export function withMove(moves: readonly WorkoutMove[], { from, to }: WorkoutMove, holds: (date: string) => boolean): WorkoutMove[] {
  const [here, there] = [originOf(moves, from), originOf(moves, to)], back = there !== null && holds(there) ? there : null;
  if (here === null || !holds(here)) return [...moves];
  const rest = moves.filter((m) => m.from !== here && m.from !== back);
  return [...rest, { from: here, to }, ...(back === null ? [] : [{ from: back, to: from }])].filter((m) => m.from !== m.to);
}

/** Why these dates make no move, whatever the plan holds. */
export function askProblem({ from, to, everyWeek }: WorkoutMove & { everyWeek?: boolean }): string | null {
  if ([from, to].some((d) => shiftCalendarDay(d, 0) !== d)) return "That day is not in the calendar.";
  if (from === to) return "The workout is on that day already.";
  return everyWeek && (to >= shiftCalendarDay(from, 7) || from >= shiftCalendarDay(to, 7)) ? "To move it every week, pick a day less than a week away." : null;
}
/** Why the workout `name` cannot go there now. `there` is the workout that the new day holds. */
export function moveProblem({ from, to }: WorkoutMove, name: string, there: string | null, today: string): string | null {
  if (to < today) return "That day is over. Pick today or a later day.";
  if (there === name) return "The workout is on that day already.";
  // The two would change places, and the other one would stand on a day that is over: nobody would do it.
  return there !== null && from < today ? `${there} is on that day, and the old day is over. Pick a free day.` : null;
}

// One-time moves of planned workouts, saved inside the plan they belong to. Each says where the workout of `from` stands now. Pure.
import { shiftCalendarDay } from "@/lib/today/calendar";

const DATE = /^\d{4}-\d\d-\d\d$/;
export type WorkoutMove = { from: string; to: string };
/** How long a program, or a week planned by name, runs, and the longest that a race plan does. */
export const PLAN_WEEKS = 4, MAX_PLAN_WEEKS = 26;

/** Moves that are damaged move nothing: the plan then stands as it was made. */
export function parseMoves(value: unknown, weeks = PLAN_WEEKS): WorkoutMove[] {
  if (!Array.isArray(value) || value.length > weeks * 7) return [];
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

/** `end`: the first day behind the plan. `planned`: what the plan gives a date, before any move. */
export type MovablePlan = { moves: readonly WorkoutMove[]; start: string; end: string; planned: (date: string) => string | null };
/** Several workouts move as one: all of them, or none. `workout`: the name that the person was told. `everyWeek`: that workout, wherever it
 *  stands, in this week and each week that is left. */
export type MoveAsk = { moves: readonly (WorkoutMove & { workout?: string })[]; everyWeek?: boolean };
/** `weeks`: in how many weeks one of them moves. `swapped`: the others that gave way, and the days they stand on now. */
export type PlannedMoves = { after: WorkoutMove[]; names: string[]; weeks: number; swapped: { name: string; to: string[] }[] };
/** `name`: the workout that cannot go there. `day`: the day that holds none. */
export type NoMove = { reason: string; name?: string; day?: string };

export const NO_WORKOUT = "No workout is planned on that day.", PLAN_CHANGED = "Your training plan changed since then, so nothing moved. Ask again.";
export const NOT_STORED = "This phone could not store the change. Free some space and try again.";
const OWN_DAY = "Each workout needs a day of its own.", ALREADY = "The workout is on that day already.";
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Why this ask makes no move, whatever the plan holds. */
export function askProblem({ moves, everyWeek }: MoveAsk): string | null {
  if (moves.some((m) => [m.from, m.to].some((d) => shiftCalendarDay(d, 0) !== d))) return "That day is not in the calendar.";
  if (everyWeek && moves.some(({ from, to }) => to >= shiftCalendarDay(from, 7) || from >= shiftCalendarDay(to, 7))) return "To move it every week, pick a day less than a week away.";
  return new Set<string | number>(moves.map(({ to }) => (everyWeek ? weekday(to) : to))).size === moves.length ? null : OWN_DAY;
}

/** What the plan holds after this ask. It writes nothing. */
export function planMoves(plan: MovablePlan, ask: MoveAsk, today: string): PlannedMoves | NoMove {
  const wrong = askProblem(ask); if (wrong) return { reason: wrong };
  // One week more: the day can be in the week before a plan that starts on a later weekday.
  const weeks = ask.everyWeek ? Array.from({ length: (plan.end > shiftCalendarDay(plan.start, PLAN_WEEKS * 7) ? MAX_PLAN_WEEKS : PLAN_WEEKS) + 1 }, (_, n) => n * 7) : [0], wanted: { name: string; origin: string; from: string; to: string }[] = [];
  for (const { from, to, workout } of ask.moves) {
    // The workout that stands on the day. For every week also the one that the plan gives that day, when it was moved away from there.
    const found = weeks.flatMap((days) => {
      const date = shiftCalendarDay(from, days);
      return [originOf(plan.moves, date), ...(ask.everyWeek ? [date] : [])].flatMap((own) => { const name = own && plan.planned(own); return name ? [{ name, origin: shiftCalendarDay(own, -days) }] : []; });
    });
    if (!found.length) return { reason: NO_WORKOUT, day: from };
    const mine = found.find((f) => workout === undefined || f.name === workout.trim()); if (!mine) return { reason: PLAN_CHANGED };
    if (wanted.some((w) => (ask.everyWeek ? weekday(w.origin) === weekday(mine.origin) : w.origin === mine.origin))) return { reason: OWN_DAY };
    wanted.push({ ...mine, from, to });
  }
  let after = [...plan.moves], why: NoMove | null = null;
  // All weeks in one list: a workout can move into the week behind it.
  const asked = weeks.flatMap((days) => wanted.map((w) => ({ ...w, days, own: shiftCalendarDay(w.origin, days), to: shiftCalendarDay(w.to, days) }))).filter((w) => plan.planned(w.own) === w.name);
  for (let left = asked; left.length;) {
    // First one whose new day none of the others still holds. Two change places only when each waits for the other.
    const next = left.find((w) => !left.some((o) => o !== w && placeOf(after, o.own) === w.to)) ?? left[0]; left = left.filter((w) => w !== next);
    const from = placeOf(after, next.own), origin = originOf(after, next.to), there = origin && plan.planned(origin);
    if (from === next.to && placeOf(plan.moves, next.own) !== from) continue; // One of the others brought it there.
    // Another one of the ask that could not leave: it gives way only for a day of the week that it was to have.
    const stays = asked.find((w) => w.own === origin && !left.includes(w) && weekday(w.to) !== weekday(from));
    const no = next.to < plan.start || next.to >= plan.end ? "Your training plan does not cover that day." : stays ? `${stays.name} is still on that day.` : moveProblem({ from, to: next.to }, { name: next.name, there, asked: next.from }, today);
    if (!no) { after = withMove(after, { from, to: next.to }, (date) => plan.planned(date) !== null); continue; }
    why ??= { reason: no, name: next.name }; if (!ask.everyWeek) return why;
  }
  const on = (moves: readonly WorkoutMove[], date: string) => { const own = originOf(moves, date); return own && plan.planned(own); };
  const moved = new Set(asked.filter((w) => on(after, w.to) === w.name && on(plan.moves, w.to) !== w.name).map((w) => w.days)).size;
  // What nobody asked for: another workout that gave way, or one of these where its new day could not take it.
  const swapped = new Map<string, string[]>();
  for (const { from: own } of [...plan.moves, ...after].filter((m, i, all) => all.findIndex((x) => x.from === m.from) === i)) {
    const name = plan.planned(own), to = placeOf(after, own);
    if (name && to !== placeOf(plan.moves, own) && !asked.some((w) => w.name === name && w.to === to)) swapped.set(name, [...(swapped.get(name) ?? []), to]);
  }
  return moved ? { after, names: wanted.map((w) => w.name), weeks: moved, swapped: [...swapped].map(([name, to]) => ({ name, to })) } : why ?? { reason: ALREADY };
}

/** Why the workout `name` cannot go there now. `there`: the workout that the new day holds. `asked`: the day that the person said. */
function moveProblem({ from, to }: WorkoutMove, { name, there, asked }: { name: string; there: string | null; asked: string }, today: string): string | null {
  if (to < today) return "That day is over. Pick today or a later day.";
  if (there === name) return ALREADY;
  if (from < today && from !== asked) return "The day it stood on is over."; // Nobody said that it was missed, so it can be done.
  // The two would change places, and the other one would stand on a day that is over: nobody would do it.
  return there !== null && from < today ? `${there} is on that day, and the old day is over. Pick a free day.` : null;
}

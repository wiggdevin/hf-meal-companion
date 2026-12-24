// One-time moves of planned workouts, saved inside the plan they belong to. Each says where the workout of `from` stands now. Pure.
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

/** Puts the workout that stands on `from` on `to`. When `to` holds one, the two change places. `holds`: was a workout planned for that date? */
export function withMove(moves: readonly WorkoutMove[], { from, to }: WorkoutMove, holds: (date: string) => boolean): WorkoutMove[] {
  const [here, there] = [originOf(moves, from), originOf(moves, to)], back = there !== null && holds(there) ? there : null;
  if (here === null || !holds(here)) return [...moves];
  const rest = moves.filter((m) => m.from !== here && m.from !== back);
  return [...rest, { from: here, to }, ...(back === null ? [] : [{ from: back, to: from }])].filter((m) => m.from !== m.to);
}

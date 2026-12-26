// Changes to the exercises of a planned workout, for each week or for one date alone. Pure.
import { MAX_EXERCISE_NAME, MAX_EXERCISES } from "@/lib/training/limits";
import { exerciseKey } from "@/lib/training/shared";

/** `remove` alone takes one out, `add` alone puts one at the end, and both together put one in the place of the other. */
export type ExerciseChange = { remove?: string; add?: string };
/** The exercises of one date alone. It is the date that the plan gave the workout, so they go along when the workout moves. */
export type DayExercises = { date: string; exercises: string[] };

/** Lists that are damaged change nothing: each day then has the exercises of its workout. */
export function parseDayExercises(value: unknown): DayExercises[] {
  if (!Array.isArray(value)) return [];
  const text = (x: unknown) => typeof x === "string" && x.trim() !== "" && x.length <= MAX_EXERCISE_NAME;
  const good = value.filter((v): v is DayExercises => typeof v === "object" && v !== null && /^\d{4}-\d\d-\d\d$/.test(v.date)
    && Array.isArray(v.exercises) && v.exercises.length > 0 && v.exercises.length <= MAX_EXERCISES && v.exercises.every(text));
  return good.length === value.length && new Set(good.map((v) => v.date)).size === good.length ? good.map(({ date, exercises }) => ({ date, exercises })) : [];
}

/** The list after those of the changes that it can take. One that holds the new exercise already still loses the old one. */
export const changeWhatFits = (list: readonly string[], changes: readonly ExerciseChange[]): string[] =>
  changes.reduce<string[]>((now, { remove, add }) => {
    const held = remove !== undefined && add !== undefined && now.some((x) => exerciseKey(x) === exerciseKey(add)), next = changeExercises(now, [held ? { remove } : { remove, add }]);
    return "reason" in next ? now : next;
  }, [...list]);

/** The list after all of the changes, or why none of them is made. */
export function changeExercises(list: readonly string[], changes: readonly ExerciseChange[]): string[] | { reason: string } {
  const after = [...list], at = (name: string) => after.findIndex((x) => exerciseKey(x) === exerciseKey(name));
  for (const { remove, add } of changes) {
    const from = remove === undefined ? after.length : at(remove), name = add?.trim().replace(/\s+/g, " ");
    if (from < 0) return { reason: `${remove} is not in that workout.` };
    if (name !== undefined) {
      if (!name || name.length > MAX_EXERCISE_NAME) return { reason: "That is not the name of an exercise." };
      const held = at(name); if (held >= 0) return { reason: `${after[held]} is in that workout already.` };
    }
    after.splice(from, 1, ...(name === undefined ? [] : [name]));
  }
  if (after.length === 0) return { reason: "A workout needs one exercise at least." };
  return after.length > MAX_EXERCISES ? { reason: `A workout holds ${MAX_EXERCISES} exercises at most.` } : after;
}

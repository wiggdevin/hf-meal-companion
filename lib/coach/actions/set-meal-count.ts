// set_meal_count: how many meals every day has, from today on. `skip_slot` leaves out one meal of one date.
import { z } from "zod";
import { groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { clarify, passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { MEAL_SLOT_IDS } from "@/lib/coach/types";

/** What Settings allows (`lib/settings/meal-count-change.ts`, which reads whole days and is too big for this list). */
export const FEWEST_MEALS = 2, MOST_MEALS = MEAL_SLOT_IDS.length;
const ANY = 99;
type Types = {
  /** `other` is a second number in the same answer. */
  kind: "set_meal_count"; input: { kind: "set_meal_count"; count: number; other?: number };
  action: GroundedBase & { kind: "set_meal_count"; count: number };
  /** `previous` is null when the app chose the number from the calorie target. */
  token: { kind: "set_meal_count"; previous: number | null; written: number };
};

export const setMealCount: ActionSpec<Types> = {
  kind: "set_meal_count",
  input: z.object({ kind: z.literal("set_meal_count"), count: z.number().int().min(1).max(ANY), other: z.number().optional() }),
  wire: {
    named: [], numbers: ["count"], fields: { count: z.number().int().min(0).max(ANY) },
    // The date that every action gets is not for this one.
    candidate: ({ kind, count }) => (count === undefined ? null : { kind, count }),
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("set_meal_count"), count: z.number().int().min(FEWEST_MEALS).max(MOST_MEALS) }),
  ground: async ({ other, ...value }) => [value.count, other ?? value.count].some((count) => count < FEWEST_MEALS || count > MOST_MEALS)
    ? clarify(`Your plan can have ${FEWEST_MEALS} to ${MOST_MEALS} meals a day, so nothing changed. Which number do you want?`)
    : other === undefined ? passThrough(value) : clarify(`Every day of your plan has the same number of meals, so nothing changed. Which one do you want, ${other} or ${value.count}?`),
  history: (a) => ` ${a.count} every day`,
  card: { title: (a) => `Set ${a.count} meals a day`, pending: (a) => `Setting ${a.count} meals a day` },
};

/** "5 meals a day, the last at 8": meal 5 gets its time once it is there. `marksFirst` still goes before it: they ate the meals of the old plan.
 *  "3 on weekdays and 5 at the weekend" are two numbers, and the plan has one: then nothing is changed, no time either, and the coach asks. */
export const countFirst = <A extends { kind: string; count?: unknown }>(actions: readonly A[]): A[] => {
  const counts = actions.filter((a) => a.kind === setMealCount.kind), last = counts.at(-1);
  if (!last) return [...actions];
  const other = counts.find((a) => a.count !== last.count)?.count;
  const others = actions.filter((a) => a.kind !== setMealCount.kind);
  return other === undefined ? [last, ...others] : [{ ...last, other }, ...others.filter((a) => a.kind !== "set_meal_times")];
};

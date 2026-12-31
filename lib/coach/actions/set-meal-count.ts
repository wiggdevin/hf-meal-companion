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
  kind: "set_meal_count"; input: { kind: "set_meal_count"; count: number };
  action: GroundedBase & { kind: "set_meal_count"; count: number };
  /** `previous` is null when the app chose the number from the calorie target. */
  token: { kind: "set_meal_count"; previous: number | null; written: number };
};

export const setMealCount: ActionSpec<Types> = {
  kind: "set_meal_count",
  input: z.object({ kind: z.literal("set_meal_count"), count: z.number().int().min(1).max(ANY) }),
  wire: {
    named: [], numbers: ["count"], fields: { count: z.number().int().min(0).max(ANY) },
    // The date that every action gets is not for this one.
    candidate: ({ kind, count }) => (count === undefined ? null : { kind, count }),
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("set_meal_count"), count: z.number().int().min(FEWEST_MEALS).max(MOST_MEALS) }),
  ground: async (value) => value.count < FEWEST_MEALS || value.count > MOST_MEALS
    ? clarify(`Your plan can have ${FEWEST_MEALS} to ${MOST_MEALS} meals a day, so nothing changed. Which number do you want?`) : passThrough(value),
  history: (a) => ` ${a.count} every day`,
  card: { title: (a) => `Set ${a.count} meals a day`, pending: (a) => `Setting ${a.count} meals a day` },
};

/** "5 meals a day, the last at 8": meal 5 gets its time once it is there. The last number wins. `marksFirst` still goes before it: they ate the meals of the old plan. */
export const countFirst = <A extends { kind: string }>(actions: readonly A[]): A[] => {
  const counts = actions.filter((a) => a.kind === setMealCount.kind);
  return counts.length ? [...counts.slice(-1), ...actions.filter((a) => a.kind !== setMealCount.kind)] : [...actions];
};

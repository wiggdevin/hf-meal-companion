// mark_eaten / mark_not_eaten: the Eaten mark of a planned meal. The phone knows which meal that is, and what is in it.
import { z } from "zod";
import { MEAL_SLOT_IDS } from "@/lib/coach/types";
import { groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { dayLabel, displayName, slotName } from "@/lib/coach/actions/copy";
import { clarify, passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import type { FoodComponent } from "@/lib/types";

type MealSlot = (typeof MEAL_SLOT_IDS)[number];
type Kind = "mark_eaten" | "mark_not_eaten";
/** A meal that the app picked is saved with its mark, so that it stays the meal that was eaten. */
export type EatenPlate = { baseMealId: string; title: string; components: FoodComponent[] };
/** `eatenAt` is the time of the mark that was made, or taken off. `left` is the meal as that left it (`slotState`). */
export type EatenUndoToken<K extends Kind> = { kind: K; date: string; slot: MealSlot; eatenAt: string; left: string; plate?: EatenPlate };
type Types<K extends Kind> = {
  kind: K; input: { kind: K; date: string; slot: MealSlot };
  action: GroundedBase & { kind: K; date: string; slot: MealSlot }; token: EatenUndoToken<K>;
};

const specFor = <K extends Kind>(kind: K, verb: string, pending: string, as: string): ActionSpec<Types<K>> => ({
  kind, input: z.object({ kind: z.literal(kind), date: localDate(), slot: z.enum(MEAL_SLOT_IDS) }),
  wire: { named: ["date", "slot"] },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal(kind), date: z.string().regex(LOCAL_DATE), slot: z.enum(MEAL_SLOT_IDS) }),
  ground: async (value, { ports }) => kind === "mark_eaten" && ports.training && value.date > ports.training.today
    ? clarify(`${dayLabel(value.date)} has not come yet, so I did not mark ${displayName(slotName(value.slot))}.`) : passThrough(value),
  history: (a) => ` ${a.slot} on ${a.date}`,
  card: { title: (a) => `${verb} ${slotName(a.slot)} on ${dayLabel(a.date)} as ${as}`, pending: (a) => `${pending} ${slotName(a.slot)} on ${dayLabel(a.date)} as ${as}` },
});
export const markEaten = specFor("mark_eaten", "Marked", "Marking", "eaten");
export const markNotEaten = specFor("mark_not_eaten", "Marked", "Marking", "not eaten");

/** The marks come first: food that they had on top is then a side of that meal, and does not stand in its way. */
export const marksFirst = <A extends { kind: string }>(actions: readonly A[]): A[] => {
  const isMark = (a: A) => a.kind === markEaten.kind || a.kind === markNotEaten.kind;
  return [...actions.filter(isMark), ...actions.filter((a) => !isMark(a))];
};

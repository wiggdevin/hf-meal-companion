// mark_eaten / mark_not_eaten: the Eaten mark of a planned meal. The phone knows which meal that is, and what is in it.
import { z } from "zod";
import { MEAL_SLOT_IDS } from "@/lib/coach/types";
import { groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { dayLabel, displayName, slotName } from "@/lib/coach/actions/copy";
import { clarify, passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { TITLE_MAX } from "@/lib/coach/shown-day";
import type { FoodComponent } from "@/lib/types";

type MealSlot = (typeof MEAL_SLOT_IDS)[number];
type Kind = "mark_eaten" | "mark_not_eaten";
/** A meal that the app picked is saved with its mark, so that it stays the meal that was eaten. */
export type EatenPlate = { baseMealId: string; title: string; components: FoodComponent[] };
/** `eatenAt` is the time of the mark that was made, or taken off. `left` is the meal as that left it (`slotState`), `logged` what the log had for it. */
export type EatenUndoToken<K extends Kind> = { kind: K; date: string; slot: MealSlot; eatenAt: string; left: string; logged?: string[]; plate?: EatenPlate };
/** The meal as they saw it when they wrote, so that a try later on does not mark another one. */
export type SeenMeal = { title: string; kcal: number };
type Types<K extends Kind> = {
  kind: K; input: { kind: K; date: string; slot: MealSlot };
  action: GroundedBase & { kind: K; date: string; slot: MealSlot; was?: SeenMeal }; token: EatenUndoToken<K>;
};
/** Why a meal is not marked. The server says it when it can tell, and else the phone does. */
export const NOT_MARKED = {
  recipe: (name: string) => `${name} is a recipe that you planned. Mark it on Today, where you say how much of it you ate.`,
  rules: (name: string) => `${name} has a mark from your food rules. Look at it on Today, and mark it there if you ate it.`,
  logged: (name: string, foods: string[]) => `Your log has ${foods.join(" and ")} for ${name} already. If you ate the planned meal too, mark it on Today.`,
};
/** A later time stays with the same meal. */
const changes = (other: object, { date, slot }: { date: string; slot: string }) => {
  const a = other as { kind: string; slot?: string; date?: string; from?: string; through?: string };
  return a.slot === slot && a.kind !== "move_slot" && (a.date === date || (!!a.from && a.from <= date && date <= (a.through ?? a.from)));
};

const specFor = <K extends Kind>(kind: K, verb: string, pending: string, as: string): ActionSpec<Types<K>> => ({
  kind, input: z.object({ kind: z.literal(kind), date: localDate(), slot: z.enum(MEAL_SLOT_IDS) }),
  wire: { named: ["date", "slot"] },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal(kind), date: z.string().regex(LOCAL_DATE), slot: z.enum(MEAL_SLOT_IDS),
    was: z.object({ title: z.string().min(1).max(TITLE_MAX), kcal: z.number().min(0) }).optional() }),
  ground: async (value, { ports, userId, asked = [] }) => {
    const { date, slot } = value, name = displayName(slotName(slot)), eat = kind === "mark_eaten";
    if (eat && ports.training && date > ports.training.today) return clarify(`${dayLabel(date)} has not come yet, so I did not mark ${name}.`);
    const other = eat ? asked.find((a) => a !== value && a.kind !== kind && changes(a, value)) : undefined;
    if (other) return clarify(other.kind === "log_meal" ? `This answer has food for ${name} too, so I did not mark the planned meal as eaten. If you ate both, mark it on Today.`
      : `This answer changes ${name} too, so I did not mark it as eaten. Tell me again when it is right.`);
    const meal = await ports.plannedMeal?.(userId, date, slot).catch(() => null), plate = meal?.plate;
    if (!eat) return plate ? clarify(`${name} is not marked as eaten.`) : passThrough(value);
    if (meal?.eaten) return clarify(`${name} is marked as eaten already.`);
    if (plate?.recipe) return clarify(NOT_MARKED.recipe(name));
    if (plate && !plate.clear) return clarify(NOT_MARKED.rules(name));
    if (meal?.logged.length) return clarify(NOT_MARKED.logged(name, meal.logged));
    return passThrough({ ...value, ...(plate ? { was: { title: plate.title, kcal: plate.kcal } } : {}) });
  },
  history: (a) => ` ${a.slot} on ${a.date}`,
  card: { title: (a) => `${verb} ${slotName(a.slot)} on ${dayLabel(a.date)} as ${as}`, pending: (a) => `${pending} ${slotName(a.slot)} on ${dayLabel(a.date)} as ${as}` },
});
export const markEaten = specFor("mark_eaten", "Marked", "Marking", "eaten");
export const markNotEaten = specFor("mark_not_eaten", "Marked", "Marking", "not eaten");

/** The marks come first: the app picks the open meals again once other food is logged, and they ate the ones that they saw. */
export const marksFirst = <A extends { kind: string }>(actions: readonly A[]): A[] => {
  const isMark = (a: A) => a.kind === markEaten.kind || a.kind === markNotEaten.kind;
  return [...actions.filter(isMark), ...actions.filter((a) => !isMark(a))];
};

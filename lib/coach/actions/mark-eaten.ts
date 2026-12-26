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
const MAX_MORE = MEAL_SLOT_IDS.length - 1;
type Kind = "mark_eaten" | "mark_not_eaten";
/** A meal that the app picked is saved with its mark, so that it stays the meal that was eaten. */
export type EatenPlate = { baseMealId: string; title: string; components: FoodComponent[] };
/** `eatenAt` is the time of the mark that was made, or taken off. `left` is the meal as that left it (`slotState`), `logged` what the log had for it. */
export type EatenUndoToken<K extends Kind> = { kind: K; date: string; slot: MealSlot; eatenAt: string; left: string; logged?: string[]; plate?: EatenPlate };
/** The meal as they saw it when they wrote, so that a try later on does not mark another one. */
export type SeenMeal = { title: string; kcal: number };
type Types<K extends Kind> = {
  kind: K; input: { kind: K; date: string; slot: MealSlot; more?: MealSlot[] };
  action: GroundedBase & { kind: K; date: string; slot: MealSlot; was?: SeenMeal }; token: EatenUndoToken<K>;
};
/** Why a meal is not marked. The server says it when it can tell, and else the phone does. */
export const NOT_MARKED = {
  recipe: (name: string) => `${name} is a recipe that you planned. Mark it on Today, where you say how much of it you ate.`,
  rules: (name: string) => `${name} has a mark from your food rules. Look at it on Today, and mark it there if you ate it.`,
  logged: (name: string, foods: string[]) => `Your log has ${foods.join(" and ")} for ${name} already. If you ate the planned meal too, mark it on Today.`,
};
/** These make another meal of it, or say that it was not eaten. A later time, or one food more, stays with the meal that they saw. */
const REPLACES = new Set(["log_meal", "set_slot_meal", "restore_slot", "skip_slot", "mark_not_eaten"]);
const replaces = (other: object, { date, slot }: { date: string; slot: string }) => {
  const a = other as { kind: string; slot?: string; date?: string; from?: string; through?: string; weekdays?: number[]; meals?: { date: string; slot: string }[] };
  return !!a.meals?.some((m) => m.date === date && m.slot === slot) || REPLACES.has(a.kind) && a.slot === slot && (a.date === date || (!!a.from && a.from <= date && date <= (a.through ?? a.from)
    && (!a.weekdays?.length || a.weekdays.includes(new Date(`${date}T12:00:00Z`).getUTCDay()))));
};

/** `log_meal` puts the time first in its words, so one can stand here too: it is no meal, and no reason to refuse the answer. */
const NO_SLOT = /^(?:(?:at\s+)?(?:\d{1,2}(?:[:.]\d\d){1,2}(?:\s*[ap]\.?m\.?)?|\d{1,2}\s*[ap]\.?m\.?|noon|now))?$/i;
const otherSlots = (more: unknown) => (Array.isArray(more) ? more : []).flatMap((s) => String(s).split(",")).map((s) => s.trim()).filter((s) => !NO_SLOT.test(s)).map((s) => s.replace(/^meal[\s-]*(?=\d$)/i, "meal-"));

const specFor = <K extends Kind>(kind: K, verb: string, pending: string, as: string): ActionSpec<Types<K>> => ({
  kind, input: z.object({ kind: z.literal(kind), date: localDate(), slot: z.enum(MEAL_SLOT_IDS), more: z.array(z.enum(MEAL_SLOT_IDS)).max(MAX_MORE).optional() }),
  wire: { named: ["date", "slot"], stringsRest: { field: "more", max: MAX_MORE }, fields: { more: z.array(z.string().max(20)).max(MAX_MORE) }, stringsDoc: ", the other slots of that date",
    candidate: ({ more, ...c }) => { const slots = otherSlots(more); return slots.length ? { ...c, more: slots } : c; } },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal(kind), date: z.string().regex(LOCAL_DATE), slot: z.enum(MEAL_SLOT_IDS),
    was: z.object({ title: z.string().min(1).max(TITLE_MAX), kcal: z.number().min(0) }).optional() }),
  ground: async ({ more: _more, ...value }, { ports, userId, asked = [] }) => {
    void _more;
    const { date, slot } = value, name = displayName(slotName(slot)), eat = kind === "mark_eaten";
    if (eat && ports.training && date > ports.training.today) return clarify(`${dayLabel(date)} has not come yet, so I did not mark ${name}.`);
    const other = eat ? asked.find((a) => replaces(a, value)) : undefined;
    if (other && (other as { instead?: true }).instead) return clarify(`This answer puts other food in the place of ${name}, so I did not mark the planned meal as eaten. Tell me what you ate, if that is wrong.`);
    if (other) return clarify(other.kind === "log_meal" ? `This answer has food for ${name} too, so I did not mark the planned meal as eaten. If you ate both, mark it on Today.`
      : `This answer changes ${name} too, so I did not mark it as eaten. Tell me again when it is right.`);
    const meal = await ports.plannedMeal?.(userId, date, slot).catch(() => null), plate = meal?.plate;
    if (!eat) return plate ? clarify(`${name} is not marked as eaten.`) : passThrough(value);
    if (meal?.eaten) return clarify(`${name} is marked as eaten already.`);
    if (meal?.none) return clarify(`I see no open meal for ${name} on ${dayLabel(date)}, so I did not mark it. If you ate it, mark it on Today.`);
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

/** The marks come first: the app picks the open meals again once other food is logged, and they ate the ones that they saw.
    A meal that a log takes the place of needs no word that it was not eaten. */
export const marksFirst = <A extends { kind: string }>(actions: readonly A[]): A[] => {
  const isMark = (a: A) => a.kind === markEaten.kind || a.kind === markNotEaten.kind;
  // One action for each meal, so that each has a card and an Undo of its own.
  const marks = actions.filter(isMark).flatMap((a) => { const { more = [], ...one } = a as A & { slot: string; more?: string[] }; return [one.slot, ...more].map((slot) => ({ ...one, slot })); });
  const same = (a: object) => JSON.stringify(a), once = marks.filter((a, i) => marks.findIndex((b) => same(b) === same(a)) === i);
  const place = (a: object) => { const { date, slot } = a as { date?: string; slot?: string }; return `${date} ${slot}`; };
  const taken = new Set(actions.filter((a) => (a as { instead?: true }).instead).map(place));
  return [...once.filter((a) => a.kind !== markNotEaten.kind || !taken.has(place(a))) as unknown as A[], ...actions.filter((a) => !isMark(a))];
};

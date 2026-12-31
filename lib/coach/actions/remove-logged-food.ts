// remove_logged_food: foods that they did not eat, out of a meal that is logged. The server finds each food in the meal; the phone writes, and keeps the foods for Undo.
import { z } from "zod";
import { displayName, itemLine } from "@/lib/coach/actions/copy";
import { foodName, grams, groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify, knownEntry } from "@/lib/coach/actions/ground-kit";
import { foodsMeant, loggedMeal } from "@/lib/coach/actions/logged-meal";
import type { ActionSpec, LoggedFoods } from "@/lib/coach/actions/spec";
import { foodNamed, wordsOf } from "@/lib/coach/food-names";
import { deriveMealTitle } from "@/lib/coach/meal-title";
import type { TakenOut } from "@/lib/log/correct-portion";

const MAX_FOODS = 8;
const input = z.object({ kind: z.literal("remove_logged_food"), entryId: z.uuid(), items: z.array(z.object({ name: foodName, grams: grams.optional() })).max(MAX_FOODS).optional() });
const foods = z.array(z.object({ name: foodName, itemId: z.uuid() })).min(1).max(MAX_FOODS);
const newTitle = z.object({ was: z.string().min(1).max(80), now: z.string().min(1).max(80) });
type Title = z.infer<typeof newTitle>;
type Types = {
  kind: "remove_logged_food"; input: z.infer<typeof input>;
  /** `title`: the name of the meal told of the food, and says the rest from now on. */
  action: GroundedBase & { kind: "remove_logged_food"; entryId: string; what: string; foods: z.infer<typeof foods>; title?: Title };
  token: { kind: "remove_logged_food"; date: string; entryId: string; foods: TakenOut[]; title?: Title; flags: string[] };
};

/** "Chicken and rice" is no name for the chicken alone. "Rice bowl at Mum's" stays: they may have named it. */
function titleWithout(meal: LoggedFoods, out: LoggedFoods["foods"]): Title | undefined {
  const names = (food: { name: string }) => meal.title.split(/,|&|\+|\b(?:and|with|on)\b/i).some((part) => part.trim() && foodNamed([food], part, ""));
  const now = meal.title && (meal.title === deriveMealTitle(meal.foods) || out.some(names)) ? deriveMealTitle(meal.foods.filter((food) => !out.includes(food))) : null;
  return now && now !== meal.title ? { was: meal.title, now } : undefined;
}
/** "The rice" is a part of "Chicken with rice". */
function onlyPart(food: string, said: string): boolean {
  const words = wordsOf(said), parts = food.split(",")[0].split(/&|\b(?:and|with|on|in)\b/i).filter((part) => part.trim());
  return parts.length > 1 && !parts.every((part) => wordsOf(part).some((word) => words.includes(word)));
}
const taken = (a: Types["action"]) => `${a.foods.length === 1 ? displayName(a.foods[0].name) : `${a.foods.length} foods`} out of ${a.what}`;

export const removeLoggedFood: ActionSpec<Types> = {
  kind: "remove_logged_food", input, wire: { named: ["entryId", "items"] },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("remove_logged_food"), entryId: z.uuid(), what: z.string().max(200), foods, title: newTitle.optional() }),
  ground: async ({ entryId, items = [] }, kit) => {
    const entry = await knownEntry(kit, entryId);
    if ("clarification" in entry) return clarify(entry.clarification);
    if (!items.length) return clarify(`Which food in ${entry.what} should I take out?`);
    const meal = await loggedMeal(kit, entryId, entry.what, "take a food out of");
    if ("question" in meal) return clarify(meal.question);
    const held = foodsMeant(meal, entry.what, items);
    if ("question" in held) return clarify(held.question);
    const some = items.findIndex((item, i) => (item.grams && item.grams < held[i].grams * 0.95) || onlyPart(held[i].name, item.name));
    if (some >= 0) return clarify(`${entry.what} has ${itemLine(held[some])}. Did you eat none of it? If you ate some, tell me how much.`);
    if (held.length === meal.foods.length) return clarify(`That is all there is in ${entry.what}. Do you want me to delete the whole entry?`);
    const title = titleWithout(meal, held);
    return act((actionId) => ({ kind: "remove_logged_food", entryId, what: entry.what, foods: held.map(({ name, itemId }) => ({ name, itemId })), ...(title ? { title } : {}), actionId, flagged: [] }));
  },
  history: (a) => ` ${a.entryId} ${a.what} → without ${a.foods.map((food) => food.name).join(", ")}`,
  card: { title: (a) => `Took ${taken(a)}`, pending: (a) => `Taking ${taken(a)}`, lines: (a) => a.foods.length === 1 ? [] : a.foods.map((food) => ({ name: displayName(food.name), grams: null })) },
};

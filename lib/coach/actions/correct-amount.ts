// correct_amount: the grams of foods in a meal that is logged. The phone finds each food in the meal, and keeps the old amounts for Undo.
import { z } from "zod";
import { displayName, itemLine } from "@/lib/coach/actions/copy";
import { foodName, grams, groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify, knownEntry } from "@/lib/coach/actions/ground-kit";
import { foodNamed } from "@/lib/coach/food-names";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import type { PortionWords } from "@/lib/log/correct-portion";

const MAX_FOODS = 8;
const input = z.object({ kind: z.literal("correct_amount"), entryId: z.uuid(), items: z.array(z.object({ name: foodName, grams: grams.optional() })).max(MAX_FOODS).optional() });
/** `itemId` and `was` when the server has the meal: which food it is, and the amount that this corrects. */
const foods = z.array(z.object({ name: foodName, grams, itemId: z.uuid().optional(), was: z.number().min(0).optional() })).min(1).max(MAX_FOODS);
const tenth = (value: number) => Math.max(0.1, Math.round(value * 10) / 10);
type Types = {
  kind: "correct_amount"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "correct_amount"; entryId: string; what: string; foods: z.infer<typeof foods> };
  /** `grams` is what the coach wrote; `before` is what Undo writes. */
  token: { kind: "correct_amount"; date: string; entryId: string; was: { itemId: string; grams: number; before: PortionWords & { grams: number } }[] };
};

export const correctAmount: ActionSpec<Types> = {
  kind: "correct_amount", input, wire: { named: ["entryId", "items"] },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("correct_amount"), entryId: z.uuid(), what: z.string().max(200), foods }),
  ground: async ({ entryId, items = [] }, kit) => {
    const entry = await knownEntry(kit, entryId);
    if ("clarification" in entry) return clarify(entry.clarification);
    if (!items.length) return clarify(`Which food in ${entry.what} was it, and how much?`);
    const none = items.find((item) => !item.grams);
    if (none) return clarify(`How much ${none.name} was it? I cannot take a food out of a logged meal: for that, delete ${entry.what} and log it again without it.`);
    const meal = await kit.ports.loggedFoods?.(kit.userId, entryId).catch((e: unknown) => { console.warn("coach could not read the foods of an entry", e); return null; });
    if (meal && !meal.correctable) return clarify(`${entry.what} was logged from a photo, a label or by voice, so I cannot correct the amounts in it. To change it, delete it and log it again.`);
    const held = items.map((item) => (meal ? foodNamed(meal.foods, item.name, meal.title) : null));
    const unclear = meal ? held.findIndex((food, i) => !food || held.indexOf(food) !== i) : -1;
    if (unclear >= 0) return clarify(`I could not tell which food is "${items[unclear].name}". ${entry.what} has ${meal!.foods.map((f) => (f.grams === null ? f.name : `${f.name} (${f.grams} g)`)).join(", ")}. Which one do you mean?`);
    const wanted = items.map((item, i) => ({ name: held[i]?.name ?? item.name, grams: tenth(item.grams!), ...(held[i] ? { itemId: held[i].itemId, was: held[i].grams ?? undefined } : {}) })).filter((food) => food.was !== food.grams);
    if (!wanted.length) return clarify(`${entry.what} has that already: ${items.map((item, i) => itemLine({ name: held[i]!.name, grams: item.grams! })).join(", ")}.`);
    return act((actionId) => ({ kind: "correct_amount", entryId, what: entry.what, foods: wanted, actionId, flagged: [] }));
  },
  history: (a) => ` ${a.entryId} ${a.what} → ${a.foods.map(itemLine).join(", ")}`,
  card: { title: (a) => `Corrected ${a.what}`, pending: (a) => `Correcting ${a.what}`, lines: (a) => a.foods.map((f) => ({ name: displayName(f.name), grams: f.grams })) },
};

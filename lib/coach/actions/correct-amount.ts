// correct_amount: the grams of foods in a meal that is logged. The server finds each food in the meal; the phone writes, and keeps the old amounts for Undo.
import { z } from "zod";
import { displayName, itemLine } from "@/lib/coach/actions/copy";
import { foodName, grams, groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify, knownEntry } from "@/lib/coach/actions/ground-kit";
import { foodsMeant, loggedMeal } from "@/lib/coach/actions/logged-meal";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import type { PortionWords } from "@/lib/log/mass";

const MAX_FOODS = 8;
const input = z.object({ kind: z.literal("correct_amount"), entryId: z.uuid(), items: z.array(z.object({ name: foodName, grams: grams.optional() })).max(MAX_FOODS).optional() });
/** `was` is the amount that this corrects, so that an old card never changes a newer one. */
const foods = z.array(z.object({ name: foodName, grams, itemId: z.uuid(), was: z.number().min(0) })).min(1).max(MAX_FOODS);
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
    if (none) return clarify(`How much ${none.name} was it? If you did not eat it, I can take it out of ${entry.what}.`);
    const meal = await loggedMeal(kit, entryId, entry.what, "correct the amounts in");
    if ("question" in meal) return clarify(meal.question);
    const held = foodsMeant(meal, entry.what, items.map(({ name }) => ({ name })));
    if ("question" in held) return clarify(held.question);
    const all = items.map((item, i) => ({ name: held[i].name, grams: tenth(item.grams!), itemId: held[i].itemId, was: held[i].grams })), wanted = all.filter((food) => Math.abs(food.was - food.grams) >= 0.05);
    if (!wanted.length) return clarify(`${entry.what} has that already: ${all.map(itemLine).join(", ")}.`);
    return act((actionId) => ({ kind: "correct_amount", entryId, what: entry.what, foods: wanted, actionId, flagged: [] }));
  },
  history: (a) => ` ${a.entryId} ${a.what} → ${a.foods.map(itemLine).join(", ")}`,
  card: { title: (a) => `Corrected ${a.what}`, pending: (a) => `Correcting ${a.what}`, lines: (a) => a.foods.map((f) => ({ name: displayName(f.name), grams: f.grams })) },
};

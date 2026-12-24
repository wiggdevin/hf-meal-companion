// correct_amount: the grams of foods in a meal that is logged. The phone finds each food in the meal, and keeps the old amounts for Undo.
import { z } from "zod";
import { displayName, itemLine } from "@/lib/coach/actions/copy";
import { foodName, grams, groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify, knownEntry } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import type { PortionWords } from "@/lib/log/correct-portion";

const MAX_FOODS = 8;
const input = z.object({ kind: z.literal("correct_amount"), entryId: z.uuid(), items: z.array(z.object({ name: foodName, grams: grams.optional() })).max(MAX_FOODS).optional() });
const foods = z.array(z.object({ name: foodName, grams })).min(1).max(MAX_FOODS);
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
    return act((actionId) => ({ kind: "correct_amount", entryId, what: entry.what, foods: items.map((i) => ({ name: i.name, grams: Math.max(0.1, Math.round(i.grams! * 10) / 10) })), actionId, flagged: [] }));
  },
  history: (a) => ` ${a.entryId} ${a.what} → ${a.foods.map(itemLine).join(", ")}`,
  card: { title: (a) => `Corrected ${a.what}`, pending: (a) => `Correcting ${a.what}`, lines: (a) => a.foods.map((f) => ({ name: displayName(f.name), grams: f.grams })) },
};

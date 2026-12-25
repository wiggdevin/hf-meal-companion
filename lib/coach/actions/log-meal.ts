// log_meal: logs an eaten meal as one entry; off-plan foods are marked, never refused.
import { z } from "zod";
import { deriveMealTitle } from "@/lib/coach/meal-title";
import { actionItem, CLOCK_TIME, clockTime, groundedActionItemSchema, groundedBaseSchema, LOCAL_DATE, localDate, LOG_SLOT_IDS,
  mealTitle, withDerivedTitle, type GroundedActionItem, type GroundedBase, type LogSlot } from "@/lib/coach/actions/fields";
import { itemLine, slotName } from "@/lib/coach/actions/copy";
import { act, clarify, flagged, groundItems } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { MEAL_SLOT_IDS } from "@/lib/coach/types";
import type { SlotId, SlotOverride } from "@/lib/types";

const input = z.object({
  kind: z.literal("log_meal"), date: localDate(), slot: z.enum(LOG_SLOT_IDS), title: mealTitle.optional(),
  items: z.array(actionItem).min(1).max(8), note: z.string().max(2000).optional(), at: clockTime().optional(),
  instead: z.union([z.boolean(), z.number()]).optional(),
});
type Input = z.infer<typeof input>;
/** The planned meal that the log took the place of, for Undo: how the slot was, how that left it (`slotState`), and the time of its mark. */
export type TookPlace = { slot: SlotId; previous: SlotOverride | null; left: string; eatenAt: string };
/** Any other number is an amount that stands in the wrong place. */
export const isInstead = (value: unknown) => value === true || value === 1;
const isPlanSlot = (slot: LogSlot) => (MEAL_SLOT_IDS as readonly string[]).includes(slot);

export const logMeal: ActionSpec<{
  kind: "log_meal"; input: Input; loose: Omit<Input, "title"> & { title?: string };
  action: GroundedBase & { kind: "log_meal"; date: string; slot: LogSlot; title?: string; items: GroundedActionItem[]; note?: string; at?: string; instead?: true };
  token: { kind: "log_meal"; date: string; entryId: string; baseRev: number | null; eatenAt?: string; instead?: TookPlace };
}> = {
  kind: "log_meal", input,
  wire: {
    named: ["date", "slot", "title", "items"], strings: ["at", "note"], numbers: ["instead"],
    fields: { note: z.string().max(2000), at: z.string(), instead: z.boolean() },
    numbersDoc: ", 1 when it took the place of the planned meal of that slot",
    stringsDoc: ", using an empty at placeholder for note-only logs",
  },
  replay: z.object({
    ...groundedBaseSchema, kind: z.literal("log_meal"), date: z.string().regex(LOCAL_DATE),
    slot: z.enum(LOG_SLOT_IDS), title: mealTitle, items: z.array(groundedActionItemSchema).min(1).max(8),
    note: z.string().max(2000).optional(), at: z.string().regex(CLOCK_TIME).optional(), instead: z.literal(true).optional(),
  }),
  normalizeReplay: withDerivedTitle,
  ground: async ({ instead, ...rawInput }, kit) => {
    const title = rawInput.title ?? deriveMealTitle(rawInput.items);
    if (!title) return clarify("What should I call that meal?");
    const grounded = await groundItems(kit, rawInput.items);
    return "missing" in grounded ? clarify(...grounded.missing)
      : act((actionId) => ({ ...rawInput, title, ...(isInstead(instead) && isPlanSlot(rawInput.slot) ? { instead: true as const } : {}), actionId, flagged: flagged(grounded.items), items: grounded.items }));
  },
  history: (a) => ` ${a.slot}${a.at ? ` at ${a.at}` : ""}${a.instead ? " in place of the plan" : ""} → ${a.items.map(itemLine).join(", ")}`,
  card: {
    title: (a) => a.slot === "snack" ? `Logged a snack${a.at ? ` at ${a.at}` : ""}` : `Logged ${slotName(a.slot)}${a.instead ? ", in place of the plan" : ""}`,
    lines: (a) => a.items, macroItems: (a) => a.items,
  },
};

// log_meal: logs an eaten meal as one entry; off-plan foods are marked, never refused.
import { z } from "zod";
import { deriveMealTitle } from "@/lib/coach/meal-title";
import { actionItem, CLOCK_TIME, clockTime, describedEnum, groundedActionItemSchema, groundedBaseSchema, LOCAL_DATE, localDate, LOG_SLOT_IDS,
  mealTitle, withDerivedTitle, type GroundedActionItem, type GroundedBase, type LogSlot } from "@/lib/coach/actions/fields";
import { itemLine, slotName } from "@/lib/coach/actions/copy";
import { act, clarify, flagged, groundItems } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { MEAL_SLOT_IDS } from "@/lib/coach/types";
import type { SlotId, SlotOverride } from "@/lib/types";

const input = z.object({
  kind: z.literal("log_meal"), date: localDate(), slot: z.enum(LOG_SLOT_IDS), title: mealTitle.optional(),
  // The prompt sends 0 for a serving that the model cannot judge. Grounding then takes the household portion or a usual serving.
  items: z.array(actionItem.partial({ grams: true })).min(1).max(8), note: z.string().max(2000).optional(), at: clockTime().optional(),
  instead: z.literal(true).optional(),
});
type Input = z.infer<typeof input>;
/** The planned meal that the log took the place of, for Undo: how the slot was, how that left it (`slotState`), the time of its mark, and the logs that were there before (`beside`). */
export type TookPlace = { slot: SlotId; previous: SlotOverride | null; left: string; eatenAt: string; beside?: string[] };
/** A word, because a number in its place could be how many they ate. */
const WORDS = ["at", "note", "instead"] as const, isInstead = (value: unknown, key: string) =>
  typeof value === "string" && (key === "instead" ? /^\W*(?:instead|in place)\b/i : /^\W*instead\W*$/i).test(value);
const isPlanSlot = (slot: LogSlot) => (MEAL_SLOT_IDS as readonly string[]).includes(slot);

export const logMeal: ActionSpec<{
  kind: "log_meal"; input: Input; loose: Omit<Input, "title"> & { title?: string };
  action: GroundedBase & { kind: "log_meal"; date: string; slot: LogSlot; title?: string; items: GroundedActionItem[]; note?: string; at?: string; instead?: true;
    /** The server alone sets these: the log waits for a tap, and when they asked for it (`waiting-log.ts`). */ confirm?: true; askedAt?: string };
  token: { kind: "log_meal"; date: string; entryId: string; baseRev: number | null; eatenAt?: string; instead?: TookPlace };
}> = {
  kind: "log_meal", input,
  wire: {
    named: ["date", "slot", "title", "items"], strings: WORDS,
    fields: { note: z.string().max(2000), at: z.string(), instead: describedEnum(["instead"]) },
    stringsDoc: ", using an empty at placeholder for note-only logs, and \"instead\" when it took the place of the planned meal",
    candidate: (c) => {
      const rest = Object.fromEntries(Object.entries(c).filter(([key, value]) => key !== "instead" && !((WORDS as readonly string[]).includes(key) && isInstead(value, key))));
      return WORDS.some((key) => isInstead(c[key], key)) ? { ...rest, instead: true } : rest;
    },
  },
  replay: z.object({
    ...groundedBaseSchema, kind: z.literal("log_meal"), date: z.string().regex(LOCAL_DATE),
    slot: z.enum(LOG_SLOT_IDS), title: mealTitle, items: z.array(groundedActionItemSchema).min(1).max(8),
    note: z.string().max(2000).optional(), at: z.string().regex(CLOCK_TIME).optional(), instead: z.literal(true).optional(),
    confirm: z.literal(true).optional(), askedAt: z.string().regex(CLOCK_TIME).optional(),
  }),
  normalizeReplay: withDerivedTitle,
  ground: async ({ instead, ...rawInput }, kit) => {
    const title = rawInput.title ?? deriveMealTitle(rawInput.items);
    if (!title) return clarify("What should I call that meal?");
    const grounded = await groundItems(kit, rawInput.items, true);
    return "missing" in grounded ? clarify(...grounded.missing)
      : act((actionId) => ({ ...rawInput, title, ...(instead && isPlanSlot(rawInput.slot) ? { instead: true as const } : {}), actionId, flagged: flagged(grounded.items), items: grounded.items }));
  },
  history: (a) => ` ${a.slot}${a.at ? ` at ${a.at}` : ""}${a.instead ? " in place of the plan" : ""} → ${a.items.map(itemLine).join(", ")}${a.confirm ? ` (it waits on a card with Confirm: it is logged only if the entries of ${a.date} have it, so look there before you log it again)` : ""}`,
  card: {
    title: (a) => a.slot === "snack" ? `Logged a snack${a.at ? ` at ${a.at}` : ""}` : `Logged ${slotName(a.slot)}`,
    lines: (a) => a.items, macroItems: (a) => a.items,
  },
};

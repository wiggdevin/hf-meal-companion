// skip_slot / restore_slot: clears one meal slot for one date (or brings it back).
import { z } from "zod";
import { MEAL_SLOT_IDS, type SlotId } from "@/lib/coach/types";
import type { SlotOverride } from "@/lib/types";
import { groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { dayLabel, slotName } from "@/lib/coach/actions/copy";
import { passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";

type MealSlot = (typeof MEAL_SLOT_IDS)[number];
type Kind = "skip_slot" | "restore_slot";
export type SkipUndoToken<K extends Kind> = { kind: K; date: string; slot: SlotId; previous: SlotOverride | null; applied: SlotOverride | null };
type Types<K extends Kind> = {
  kind: K; input: { kind: K; date: string; slot: MealSlot };
  action: GroundedBase & { kind: K; date: string; slot: MealSlot }; token: SkipUndoToken<K>;
};

const specFor = <K extends Kind>(kind: K, verb: string, pending: string, extra: Partial<ActionSpec<Types<K>>> = {}): ActionSpec<Types<K>> => ({
  kind, input: z.object({ kind: z.literal(kind), date: localDate(), slot: z.enum(MEAL_SLOT_IDS) }),
  wire: { named: ["date", "slot"] },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal(kind), date: z.string().regex(LOCAL_DATE), slot: z.enum(MEAL_SLOT_IDS) }),
  ground: async (value) => passThrough(value),
  history: (a) => ` ${a.slot} on ${a.date}`,
  card: { title: (a) => `${verb} ${slotName(a.slot)} on ${dayLabel(a.date)}`, pending: (a) => `${pending} ${slotName(a.slot)} on ${dayLabel(a.date)}` },
  ...extra,
});

export const skipSlot = specFor("skip_slot", "Skipped", "Skipping", {
  prompt: { rank: 45, lines: [
    "  skip_slot { date, slot } skips one meal on one date; its share moves to the open meals.",
    "    ONLY after the person said yes to a skip offered with preview_skip's numbers. restore_slot",
    "    { date, slot } brings a skipped meal back.",
  ] },
  example: { rank: 95, lines: (ctx) => [
    '  User: "I\'ll be at the office tonight, a couple of gummy worms then crash. I\'ll eat tomorrow."',
    "  After preview_skip for the dinner slot, offer the skip with its choices and log nothing yet:",
    '  { "kind": "tool", "calls": [{ "name": "quick_replies", "args": { "options": ["Skip and rebalance", "Leave my plan"] } }] }',
    '  Final: { "kind": "final", "text": "Eating less on a busy day is fine, and tomorrow starts fresh. Want me to skip Meal 5 and log the gummy worms? Its ~520 kcal would move into Meal 4, which becomes ~900 kcal.", "actions": [] }',
    '  User: "Skip and rebalance, and log 2 gummy worms"',
    `  Final: { "kind": "final", "text": "Skipped Meal 5 and logged 2 gummy worms, 10 g.", "actions": [{ "kind": "skip_slot", "date": "${ctx.today}", "slot": "meal-5" }, { "kind": "log_meal", "date": "${ctx.today}", "slot": "snack", "title": "Gummy worms", "items": [{ "name": "gummy worms", "grams": 10 }] }] }`,
  ] },
});

export const restoreSlot = specFor("restore_slot", "Brought back", "Bringing back");

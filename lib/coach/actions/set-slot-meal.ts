// set_slot_meal: replaces a slot across one date, a <=31-day range, or selected weekdays.
import { z } from "zod";
import { calendarDateRange } from "@/lib/dates/range";
import { deriveMealTitle } from "@/lib/coach/meal-title";
import { SLOT_IDS } from "@/lib/coach/types";
import { foodName, grams, groundedActionItemSchema, groundedBaseSchema, LOCAL_DATE, localDate, mealTitle, withDerivedTitle,
  type GroundedActionItem, type GroundedBase, type PlanSlot } from "@/lib/coach/actions/fields";
import { itemLine, slotName } from "@/lib/coach/actions/copy";
import { act, clarify, flagged, groundItems } from "@/lib/coach/actions/ground-kit";
import type { SlotUndoState } from "@/lib/coach/actions/slot-items";
import type { ActionSpec } from "@/lib/coach/actions/spec";

const input = z.object({
  kind: z.literal("set_slot_meal"), from: localDate(), through: localDate(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  slot: z.enum(SLOT_IDS), title: mealTitle.optional(),
  // Optional grams fall back to household portion or usual serving during grounding.
  items: z.array(z.object({ name: foodName, grams: grams.optional() })).min(1).max(8),
});
type Input = z.infer<typeof input>;
type Action = GroundedBase & { kind: "set_slot_meal"; weekdays?: number[]; title?: string; slot: PlanSlot; items: GroundedActionItem[]; series?: true }
  & ({ date: string; from?: string; through?: string; dates?: string[] } | { date?: string; from: string; through?: string; dates: string[] });

const normalizeRange = (action: Record<string, unknown>) => {
  const from = action.from ?? action.date;
  return { ...action, from, through: action.through ?? from };
};
const RANGE_REASONS = {
  too_long: "I can plan at most 31 calendar days at once. Shorten the range and try again.",
  reversed: "The meal-plan end date must be on or after its start date.",
  invalid: "I could not read that meal-plan date range. Try the dates again.",
} as const;

/** A series waits for a tap, and it stays one when a newer change leaves one day of it. `series`: a day of an answer that plans more days. */
export const isSeries = (a: { date?: string; from?: string; through?: string; dates?: string[]; series?: true }): boolean =>
  a.series === true || new Set(a.dates).size > 1 || (a.through ?? a.from) !== a.from;

export const setSlotMeal: ActionSpec<{
  kind: "set_slot_meal"; input: Input;
  loose: Omit<Input, "from" | "through" | "title"> & { date?: string; from?: string; through?: string; title?: string };
  action: Action; token: { kind: "set_slot_meal" } & (SlotUndoState | { dates: SlotUndoState[] });
}> = {
  kind: "set_slot_meal", input, normalizeInput: normalizeRange,
  wire: {
    named: ["date", "from", "through", "weekdays", "slot", "title", "items"],
    candidate: (candidate, cleaned) => cleaned.title === undefined ? null
      : cleaned.from === undefined && cleaned.date !== undefined ? { ...candidate, from: cleaned.date } : candidate,
  },
  replay: z.object({
    ...groundedBaseSchema, kind: z.literal("set_slot_meal"),
    date: z.string().regex(LOCAL_DATE), from: z.string().regex(LOCAL_DATE), through: z.string().regex(LOCAL_DATE),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    dates: z.array(z.string().regex(LOCAL_DATE)).min(1).max(31), title: mealTitle,
    slot: z.enum(SLOT_IDS), items: z.array(groundedActionItemSchema).min(1).max(8), series: z.literal(true).optional(),
  }),
  normalizeReplay: (value) => {
    const action = withDerivedTitle(normalizeRange(value));
    const from = action.from ?? action.date;
    return { ...action, date: action.date ?? from, from, through: action.through ?? from, dates: action.dates ?? (typeof from === "string" ? [from] : undefined) };
  },
  ground: async (rawInput, kit) => {
    const derivedTitle = rawInput.title ?? deriveMealTitle(rawInput.items);
    if (!derivedTitle) return clarify("What should I call that meal?");
    const from = rawInput.from ?? rawInput.date!;
    const value = { ...rawInput, from, through: rawInput.through ?? from, title: derivedTitle };
    const grounded = await groundItems(kit, value.items);
    if ("missing" in grounded) return clarify(...grounded.missing);
    return act((actionId) => ({ ...value, actionId, flagged: flagged(grounded.items), date: from, items: grounded.items }));
  },
  expand: (action) => {
    const from = action.from ?? action.date;
    if (!from) return { clarification: RANGE_REASONS.invalid };
    const through = action.through ?? from;
    const expanded = calendarDateRange(from, through, action.weekdays);
    if (!expanded.ok) return { clarification: RANGE_REASONS[expanded.reason] };
    // One match is one day. A range tells apart a series, also when only one of its days is left.
    const { dates } = expanded, [day] = dates;
    return day ? { action: { ...action, ...(dates.length === 1 ? { date: day, from: day, through: day } : { from, through }), dates } }
      : { clarification: "That date range has none of the selected weekdays." };
  },
  history: (a) => ` ${a.slot} → ${a.items.map(itemLine).join(", ")}`,
  card: { title: (a) => `Changed ${slotName(a.slot)}`, lines: (a) => a.items, macroItems: (a) => a.items },
};

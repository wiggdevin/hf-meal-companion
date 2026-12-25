// set_meal_times: the usual time of a meal, on every day from now on. `move_slot` is for one date.
import { z } from "zod";
import { CLOCK_TIME, clockTime, groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { slotName } from "@/lib/coach/actions/copy";
import { clarify, passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { MEAL_SLOT_IDS, type MealSlotId } from "@/lib/coach/types";

const MAX_TIMES = MEAL_SLOT_IDS.length;
/** With no time, the meal goes back to the time that the app picks for it. */
type MealTime = { slot: MealSlotId; time: string | null };
/** `previous` and `written` are the times as Settings keeps them, before the whole-day shift. Null is the app's own. */
export type MealTimeChange = { slot: MealSlotId; previous: string | null; written: string | null };
type Types = {
  kind: "set_meal_times"; input: { kind: "set_meal_times"; times: MealTime[]; unread?: true };
  action: GroundedBase & { kind: "set_meal_times"; times: MealTime[] };
  token: { kind: "set_meal_times"; slots: MealTimeChange[] };
};
/** In the order that they are written: a meal, a time or "auto", and other words. */
const WORD = /meal[\s-]?([1-6])(?!\d)|(\d{1,2})(?:[:.](\d\d))?(?!\d)\s*(?:([ap])\.?m\b\.?)?|[a-z]+/gi;
const SAYS_NO_MORE = new Set("at to from is time every each day daily now on always breakfast lunch dinner".split(" "));
/** A bare hour is no time: it could be the morning or the evening. */
function clock(hour: string, minutes?: string, half?: string): string | null {
  if ((!minutes && !half) || (half && (+hour < 1 || +hour > 12))) return null;
  return `${String(half ? (+hour % 12) + (half.toLowerCase() === "p" ? 12 : 0) : +hour).padStart(2, "0")}:${minutes ?? "00"}`;
}
/** "meal-2 13:00", "Meal 2 at 1:30 pm every day", or the meal in `slot` and only a time. They are one wish: when one cannot be read, none is used. */
function mealTimes(text: string, slot: string | null): { slot: string; time: string | null }[] | null {
  const read: { slot: string; time: string | null }[] = [];
  let meal = /\bmeal/i.test(text) ? null : slot;
  for (const [word, number, hour, minutes, half] of text.matchAll(WORD)) {
    const auto = word.toLowerCase() === "auto", time = hour ? clock(hour, minutes, half) : null;
    if (number) { if (meal) return null; meal = `meal-${number}`; }
    else if (hour || auto) { if (!meal || (!time && !auto)) return null; read.push({ slot: meal, time }); meal = null; }
    else if (!SAYS_NO_MORE.has(word.toLowerCase())) return null;
  }
  return meal || !read.length ? null : read;
}
const said = ({ slot, time }: MealTime) => (time ? `${slotName(slot)} to ${time}` : `${slotName(slot)} back to the app's own time`);
const what = ({ times }: { times: MealTime[] }) => `${times.length === 1 ? said(times[0]) : `${times.length} meal times`}, every day`;
const usual = z.array(z.object({ slot: z.enum(MEAL_SLOT_IDS), time: clockTime().nullable() })).max(MAX_TIMES)
  .refine((times) => new Set(times.map((t) => t.slot)).size === times.length, "one time for each meal");

export const setMealTimes: ActionSpec<Types> = {
  kind: "set_meal_times",
  input: z.object({ kind: z.literal("set_meal_times"), times: usual, unread: z.literal(true).optional() }).refine((a) => a.times.length > 0 !== !!a.unread, "a time, or none that could be read"),
  wire: {
    named: [], stringsRest: { field: "times", max: MAX_TIMES }, fields: { times: z.array(z.string().max(40)).max(MAX_TIMES) },
    stringsDoc: ` — "meal-2 13:00" for each meal, "meal-2 auto" for the app's own time`,
    candidate: ({ kind, times, slot }) => {
      const text = (Array.isArray(times) ? times : []).filter((t) => typeof t === "string" && t.trim()).join("; "), meal = typeof slot === "string" && slot.startsWith("meal-") ? slot : null;
      if (!text && !meal) return null;
      // The person hears that nothing changed. Without this, the whole answer would be refused, and they get no answer.
      const read = usual.safeParse(mealTimes(text, meal));
      return read.success ? { kind, times: read.data } : { kind, times: [], unread: true };
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("set_meal_times"),
    times: z.array(z.object({ slot: z.enum(MEAL_SLOT_IDS), time: z.string().regex(CLOCK_TIME).nullable() })).min(1).max(MAX_TIMES) }),
  ground: async ({ unread, ...value }) => unread
    ? clarify(`I could not read which meal or what time that was, so no usual time changed. Say it like this: "Meal 4 at 19:00 every day".`) : passThrough(value),
  history: (a) => ` ${a.times.map((t) => `${t.slot} ${t.time ?? "auto"}`).join(", ")} every day`,
  card: {
    title: (a) => `Set ${what(a)}`, pending: (a) => `Setting ${what(a)}`,
    lines: (a) => (a.times.length === 1 ? [] : a.times.map((t) => ({ name: said(t), grams: null }))),
  },
};

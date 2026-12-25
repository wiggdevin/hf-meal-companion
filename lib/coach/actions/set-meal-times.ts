// set_meal_times: the usual time of a meal, on every day from now on. `move_slot` is for one date.
import { z } from "zod";
import { CLOCK_TIME, clockTime, groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { slotName } from "@/lib/coach/actions/copy";
import { passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { MEAL_SLOT_IDS, type MealSlotId } from "@/lib/coach/types";

const MAX_TIMES = MEAL_SLOT_IDS.length;
/** With no time, the meal goes back to the time that the app picks for it. */
type MealTime = { slot: MealSlotId; time: string | null };
/** `previous` and `written` are the times as Settings keeps them, before the whole-day shift. Null is the app's own. */
export type MealTimeChange = { slot: MealSlotId; previous: string | null; written: string | null };
type Types = {
  kind: "set_meal_times"; input: { kind: "set_meal_times"; times: MealTime[] };
  action: GroundedBase & { kind: "set_meal_times"; times: MealTime[] };
  token: { kind: "set_meal_times"; slots: MealTimeChange[] };
};
const LINE = /^meal[\s-]?([1-6])\s*(?:at|to|[=:→])?\s*(?:(\d{1,2})(?::(\d\d))?\s*(?:([ap])\.?m\.?)?|auto)$/i;
/** "meal-2 13:00", and "Meal 2 at 1:30 pm" too. A bare hour says nothing: null. */
function mealTime(line: string): { slot: string; time: string | null } | null {
  const [found, meal, hour, minutes, half] = LINE.exec(line.trim()) ?? [];
  if (!found || (hour && !minutes && !half) || (half && (+hour < 1 || +hour > 12))) return null;
  const h = half ? (+hour % 12) + (half.toLowerCase() === "p" ? 12 : 0) : +hour;
  return { slot: `meal-${meal}`, time: hour ? `${String(h).padStart(2, "0")}:${minutes ?? "00"}` : null };
}
const said = ({ slot, time }: MealTime) => (time ? `${slotName(slot)} to ${time}` : `${slotName(slot)} back to the app's own time`);
const what = ({ times }: { times: MealTime[] }) => `${times.length === 1 ? said(times[0]) : `${times.length} meal times`}, every day`;

export const setMealTimes: ActionSpec<Types> = {
  kind: "set_meal_times",
  input: z.object({
    kind: z.literal("set_meal_times"),
    times: z.array(z.object({ slot: z.enum(MEAL_SLOT_IDS), time: clockTime().nullable() })).min(1).max(MAX_TIMES)
      .refine((times) => new Set(times.map((t) => t.slot)).size === times.length, "one time for each meal"),
  }),
  wire: {
    named: [], stringsRest: { field: "times", max: MAX_TIMES }, fields: { times: z.array(z.string().max(40)).max(MAX_TIMES) },
    stringsDoc: ` — "meal-2 13:00" for each meal, "meal-2 auto" for the app's own time`,
    // They are one wish: when one line cannot be read, none is used.
    candidate: ({ times, ...c }) => {
      const read = (Array.isArray(times) ? times : []).filter((t): t is string => typeof t === "string" && t.trim() !== "").map(mealTime);
      return read.length && !read.includes(null) ? { kind: c.kind, times: read } : null;
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("set_meal_times"),
    times: z.array(z.object({ slot: z.enum(MEAL_SLOT_IDS), time: z.string().regex(CLOCK_TIME).nullable() })).min(1).max(MAX_TIMES) }),
  ground: async (value) => passThrough(value),
  history: (a) => ` ${a.times.map((t) => `${t.slot} ${t.time ?? "auto"}`).join(", ")} every day`,
  card: {
    title: (a) => `Set ${what(a)}`, pending: (a) => `Setting ${what(a)}`,
    lines: (a) => (a.times.length === 1 ? [] : a.times.map((t) => ({ name: said(t), grams: null }))),
  },
};

/** The plates Today shows for one date, as the phone sends them with a coach turn. The meals the app picks itself are
 * built on the phone and never saved, so the server cannot read them. Pure. */
import { z } from "zod";
import type { Macros, ResolvedDay, SlotId } from "@/lib/types";

/** Any other slot holds saved data only, which the server has. */
const SLOTS = ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"] as const satisfies readonly SlotId[];
const isPlate = (slot: SlotId): slot is typeof SLOTS[number] => (SLOTS as readonly string[]).includes(slot);
export const TITLE_MAX = 100;
const MAX_LINES = 12, NAME_MAX = 120, MAX_CHARS = 5_000;
const amount = z.number().min(0).max(20_000);
const macros = z.tuple([amount, amount, amount, amount]);
export const shownDaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slots: z.array(z.object({
    slot: z.enum(SLOTS), title: z.string().min(1).max(TITLE_MAX),
    /** No food rule marks this plate on the phone. */
    clear: z.boolean(), macros,
    /** A recipe planned for this slot. It stands over the meal the server holds for it. */
    recipe: z.literal(true).optional(),
    /** Lines that did not fit. */
    more: z.number().int().min(1).max(500).optional(),
    items: z.array(z.object({ name: z.string().min(1).max(NAME_MAX), qty: amount, unit: z.string().max(24), macros })).max(MAX_LINES),
  })).max(SLOTS.length),
});
export type ShownDay = z.infer<typeof shownDaySchema>;
export type ShownSlot = ShownDay["slots"][number];

const r1 = (v: number) => Math.round(v * 10) / 10;
const packed = (m: Macros): z.infer<typeof macros> => [Math.round(m.kcal), r1(m.protein), r1(m.carbs), r1(m.fat)];
/** A name that is cut says so: the lost end can hold the word that matters. */
const short = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1)}\u2026` : text;
export const unpacked = ([kcal, protein, carbs, fat]: ShownSlot["macros"]): Macros => ({ kcal, protein, carbs, fat });

/** The name and the calories by which the coach knows this meal. */
export const shownAs = (slot: ResolvedDay["slots"][number]) => ({ title: slot.meal ? short(slot.meal.name, TITLE_MAX) : "", kcal: Math.round(slot.macros.kcal) });
/** Open slots with a meal only: the server already holds what was eaten, and says which slots stay unknown. A day that does not fit the wire is left out. */
export function shownDayFrom(day: ResolvedDay): ShownDay | undefined {
  const slots = day.slots.flatMap((slot) => !isPlate(slot.slot) || slot.eaten || !slot.meal || !slot.components.length ? [] : [{
    slot: slot.slot, title: shownAs(slot).title, macros: packed(slot.macros),
    clear: !slot.ruleMark && !slot.componentRuleMarks?.some(Boolean),
    ...(slot.meal.id.startsWith("recipe:") ? { recipe: true as const } : {}),
    ...(slot.components.length > MAX_LINES ? { more: slot.components.length - MAX_LINES } : {}),
    items: slot.components.slice(0, MAX_LINES).map((c) => ({
      name: short(c.name, NAME_MAX), qty: r1(c.qty), unit: c.unit.slice(0, 24), macros: packed(c.macros) })),
  }]);
  const parsed = shownDaySchema.safeParse({ date: day.date, slots });
  return parsed.success && JSON.stringify(parsed.data).length <= MAX_CHARS ? parsed.data : undefined;
}

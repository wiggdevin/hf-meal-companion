/**
 * The meal card's generative note (2026-12-09): one line on where a planned meal leaves the day,
 * drawn with the coach card's `note` part (components/coach/blocks/ui.tsx `UiNote`). Code writes
 * every word and number from the card's own macros and the day's totals; no model is called, so
 * Today still renders offline and on any date.
 *
 * Pure. No I/O.
 */
import type { UiNoteNode } from "@/lib/coach/ui-blocks";
import type { Macros } from "@/lib/types";

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

/** Null for an eaten meal, a day with no targets, or a meal with nothing in it. */
export function mealNote(meal: Macros, day: { consumed: Macros; targets: Macros | null }, eaten: boolean): UiNoteNode | null {
  const targets = day.targets;
  if (eaten || !targets || meal.kcal <= 0 || targets.kcal <= 0) return null;
  const lines: string[] = [];
  if (targets.protein > 0 && meal.protein > 0) {
    lines.push(`Covers ${Math.round((meal.protein / targets.protein) * 100)}% of today's protein.`);
  }
  const left = targets.kcal - day.consumed.kcal - meal.kcal;
  lines.push(left >= 0 ? `After it, about ${fmt(left)} kcal are left for today.`
    : `After it, today is about ${fmt(-left)} kcal over target.`);
  return { type: "note", eyebrow: "In your day", text: lines.join(" ") };
}

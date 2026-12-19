/** Deterministic one-line note showing how an uneaten planned meal fits the day's macros. Pure. */
import type { UiNoteNode } from "@/lib/coach/ui-blocks";
import type { Macros } from "@/lib/types";

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

export function mealNote(
  meal: Macros, day: { consumed: Macros; targets: Macros | null; partial?: boolean; loggedSlots?: readonly string[] },
  eaten: boolean, slot?: string,
): UiNoteNode | null {
  const targets = day.targets;
  if (eaten || !targets || meal.kcal <= 0 || targets.kcal <= 0 || day.partial) return null;
  if (slot && day.loggedSlots?.includes(slot)) return null;
  const lines: string[] = [];
  if (targets.protein > 0 && meal.protein > 0) lines.push(`Covers ${Math.round((meal.protein / targets.protein) * 100)}% of today's protein.`);
  const left = targets.kcal - day.consumed.kcal - meal.kcal;
  lines.push(left >= 0 ? `After it, about ${fmt(left)} kcal are left for today.` : `After it, today is about ${fmt(-left)} kcal over target.`);
  return { type: "note", eyebrow: "In your day", text: lines.join(" ") };
}

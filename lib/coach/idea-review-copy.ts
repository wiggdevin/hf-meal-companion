import type { ComposedMeal } from "@/lib/coach/compose";

const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

export function ideaReviewCopy(
  meals: readonly ComposedMeal[], options: { notices?: readonly string[]; messages?: readonly string[] } = {},
): string {
  const lines = [
    ...(options.notices ?? []),
    meals.length === 1 ? "Here is 1 option to review." : `Here are ${meals.length} options to review.`,
    ...meals.flatMap((m) => (!m.fitsTarget && m.fitNote ? [m.fitNote] : [])),
    ...meals.flatMap((m) => (m.shortfallNote ? [m.shortfallNote] : [])),
    ...(options.messages ?? []),
    ...(meals.some((m) => m.leftOut?.length) ? ["The card shows what was left out."] : []),
  ].filter((line) => line.trim());
  return [...new Set(lines.map(sentence))].join(" ");
}

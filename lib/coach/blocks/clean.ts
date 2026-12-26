/** Words that the model wrote on a card: one line, no hidden characters, no link, cut to `max`. Nothing left is null. */
const URL = /(?:https?:\/\/|www\.)/i;
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
/** A meal's own name is not a figure. */
export const MEAL_NAME = /\bmeals? [1-9]\b/gi;
export function clean(value: string | undefined, max: number, digits = true): string | null {
  const collapsed = (value ?? "").replace(/[\t\r\n]+/g, " ").replace(HIDDEN, "").replace(/\s+/g, " ").trim();
  if (!collapsed || URL.test(collapsed) || (!digits && /\d/.test(collapsed.replace(MEAL_NAME, "")))) return null;
  const points = Array.from(collapsed).slice(0, max);
  while (points.join("").length > max) points.pop(); // respect UTF-16 schema limit without splitting emoji
  return points.join("").trim() || null;
}

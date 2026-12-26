export type HistorySource = { id: string; threadId: string; seq: number; role: "user" | "assistant"; content: string; createdAt: string };

const STOP = new Set((
  "a about again all am an and another are as ask at be been between chat conversation conversations could did "
  + "discuss do earlier for from had has have hi history how i in into is it last me my of on or other our previous "
  + "said say show talk tell that the their there these this those time to us was we were what when where which who why with you your"
).split(" "));

/** "What did I plan for dinner on Friday?" is about the meal plan, not about what was said. Only the meal plan can answer it. */
const PLANNED = "^(?:what\\s+did\\s+(?:i|we)\\s+plan|(?:can\\s+you\\s+)?remind\\s+me\\s+what\\s+(?:i|we)\\s+planned)";
const DAY = "(?:(?:on|for)\\s+)?(?:(?:this|next|last)\\s+)?(?:today|tonight|tomorrow|yesterday|(?:mon|tues|wednes|thurs|fri|satur|sun)day)";
const ASKS_THE_MEAL_PLAN = new RegExp(`${PLANNED}(?:\\s+(?:for|to\\s+eat(?:\\s+for)?)\\s+(?:my\\s+)?(?:breakfast|brunch|lunch|dinner|supper|snacks?|meals?)(?:\\s+${DAY})?|\\s+to\\s+eat\\s+${DAY}|\\s+${DAY})\\s*\\?$`, "i");

/** A question about what was said or planned before. */
export function asksWhatWasSaid(text: string): boolean {
  const question = text.trim();
  if (!/^[^.!?]{1,200}\?$/.test(question)
    || /\b(?:log|change|update|set|add|remove|move|delete|save|mark|swap|edit|clear|reschedule)\b/i.test(question)) return false;
  return /^(?:what\s+(?:was|were)\s+(?:my|our)\s+.{1,80}\b(?:idea|thought|suggestion)s?\b|what\s+did\s+(?:i|we)\s+(?:say|mention|discuss|decide|plan)\b|(?:can\s+you\s+)?remind\s+me\s+what\s+(?:i|we)\s+(?:said|discussed|decided|planned)\b)/i.test(question);
}

/** Such a question that the saved chat answers. */
export const isPastThreadQuestion = (text: string): boolean => asksWhatWasSaid(text) && !ASKS_THE_MEAL_PLAN.test(text.trim());

export function historySearchTerms(question: string): string | null {
  const words = question.toLocaleLowerCase("en-US").match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const terms = [...new Set(words.filter((word) => word.length <= 40 && !STOP.has(word)))].slice(0, 8);
  return terms.length ? terms.join(" OR ") : null;
}

export function historyExcerpt(content: string, terms: readonly string[] = []): string {
  const clean = content.replace(/\s+/g, " ").trim();
  if (clean.length <= 300) return clean;
  const lower = clean.toLocaleLowerCase("en-US");
  const hits = terms.map((t) => lower.indexOf(t.toLocaleLowerCase("en-US"))).filter((i) => i >= 0);
  const start = Math.max(0, Math.min((hits.length ? Math.min(...hits) : 0) - 70, clean.length - 300));
  return `${start > 0 ? "…" : ""}${clean.slice(start, start + 300).trim()}${start + 300 < clean.length ? "…" : ""}`;
}

function dateLabel(value: string, timeZone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Saved message";
  const format = (zone: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: zone }).format(date);
  try { return format(timeZone); } catch { return format("UTC"); }
}

export function historyAnswer(title: string, sources: readonly HistorySource[], question = "", timeZone = "UTC"): string {
  if (!sources.length) return `I could not find matching saved messages in “${title}”. Try a more specific topic or choose another chat.`;
  const terms = historySearchTerms(question)?.split(" OR ") ?? [];
  const lines = sources.map((s, i) => `[${i + 1}] ${dateLabel(s.createdAt, timeZone)} · ${s.role === "user" ? "You" : "Coach"}: “${historyExcerpt(s.content, terms)}”`);
  return `I found these saved excerpts in “${title}” (not a full summary):\n\n${lines.join("\n\n")}`;
}

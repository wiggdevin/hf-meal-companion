// Pure helper module: must not import lib/ai (keeps capture flow free of Jev code).
export const FAST_PATH_ARGUMENT_CONFIDENCE = 0.90;
export type ExtractedNumber = { value: number; unit: "min" | "hour" | "cup" | "ml" | "oz" | "kg" | "lb" | null; raw: string };
export type MissingArgs = { missing?: string[] };
type Answer<T extends string> = { choice: T; confidence?: number };
export type IntentAnswers = { direction: Answer<"later" | "earlier">; scope: Answer<"all" | "remaining" | "one_slot">; which_number?: Answer<string> };
export type IntentArgInput = { numbers: ExtractedNumber[]; raw: IntentAnswers; foodsMentioned?: string[]; message?: string };
export type IntentArgOutput<A> = { args: A; argConfidence: Record<string, number> };
export const choiceConfidence = (answer: { confidence?: number } | undefined) => (typeof answer?.confidence === "number" ? answer.confidence : 0);

export function measuredNumber(units: readonly NonNullable<ExtractedNumber["unit"]>[], numbers: ExtractedNumber[], raw: IntentAnswers) {
  const candidates = numbers.filter((c) => c.unit !== null && units.includes(c.unit));
  if (numbers.length === 1) return { candidate: candidates[0], confidence: candidates.length === 1 ? 1 : 0 };
  if (numbers.length < 2) return { candidate: undefined, confidence: 0 };
  const candidate = candidates.find((item) => item.raw === raw.which_number?.choice);
  return { candidate, confidence: candidate ? choiceConfidence(raw.which_number) : 0 };
}
export const minutesOf = (c: ExtractedNumber | undefined) => (c?.unit === "min" ? c.value : c?.unit === "hour" ? c.value * 60 : undefined);
export const mlOf = (c: ExtractedNumber | undefined) => (c?.unit === "ml" ? c.value : c?.unit === "cup" ? c.value * 240 : c?.unit === "oz" ? Math.round(c.value * 29.57 * 100) / 100 : undefined);
export const kgOf = (c: ExtractedNumber | undefined) => (c?.unit === "kg" ? c.value : c?.unit === "lb" ? Math.round((c.value / 2.2046226218) * 100) / 100 : undefined);
const FOOD_LIST = /,|&|\+|\b(?:and|or|plus|with|also|then)\b/i;
export function foodArgs(foodsMentioned: string[] | undefined): MissingArgs & { name?: string } {
  const names = (foodsMentioned ?? []).map((f) => f.trim()).filter(Boolean);
  return names.length === 1 && !FOOD_LIST.test(names[0]) ? { name: names[0] } : { missing: ["name"] };
}
const WEEKDAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DAY_WORDS: readonly { re: RegExp; offset: number | null }[] = [
  { re: /\b(?:yesterday|last\s+night)\b/i, offset: -1 }, { re: /\btomorrow\b/i, offset: 1 },
  { re: new RegExp(`\\b${WEEKDAY}s?\\b`, "i"), offset: null },
  { re: /\b(?:\d+|a|one|two|three|four|five|six|seven)\s+(?:days?|weeks?)\s+(?:ago|from\s+now)\b/i, offset: null },
  { re: /\b(?:last|next)\s+(?:week|month)\b|\bday\s+(?:before|after)\b|\bthe\s+other\s+day\b/i, offset: null },
  { re: /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\bon\s+(?:the\s+)?\d{1,2}(?:\/\d{1,2}|st|nd|rd|th)\b/i, offset: null },
  { re: new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b`, "i"), offset: null },
];
export function statedDay(message: string): "today" | { offset: number } | "other" {
  const offsets = DAY_WORDS.filter((w) => w.re.test(message)).map((w) => w.offset);
  if (offsets.length === 0) return "today";
  if (offsets.length > 1 || offsets[0] === null) return "other";
  return /\b(?:today|tonight|this\s+morning)\b/i.test(message) ? "other" : { offset: offsets[0] };
}
export const addLocalDays = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
export function dayArgs(message: string | undefined, allowed: readonly number[]): { dayOffset?: number; missing?: string[]; argConfidence: Record<string, number> } {
  const day = statedDay(message ?? "");
  return day === "today" ? { argConfidence: {} } : day !== "other" && allowed.includes(day.offset) ? { dayOffset: day.offset, argConfidence: { date: 1 } } : { missing: ["date"], argConfidence: {} };
}
